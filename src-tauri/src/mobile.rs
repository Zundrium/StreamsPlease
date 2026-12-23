use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum MobileAction {
    Init {
        language: String,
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
    Fullscreen {
        value: bool,
    },
    Background,
}

fn local_media(url: &str, port: u16) -> bool {
    if url.len() > 4096 {
        return false;
    }
    let Some(path) = url.strip_prefix(&format!("http://127.0.0.1:{port}/torrents/")) else {
        return false;
    };
    let mut parts = path.split('/');
    let numeric = |part: Option<&str>| {
        part.is_some_and(|s| s.bytes().all(|c| c.is_ascii_digit()) && s.parse::<u32>().is_ok())
    };
    numeric(parts.next())
        && parts.next() == Some("stream")
        && numeric(parts.next())
        && parts.next().is_some_and(|name| {
            !matches!(name, "" | "." | "..")
                && name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.!~*'()%".contains(&b))
        })
        && parts.next().is_none()
}

fn validate(action: &MobileAction, port: u16) -> Result<(), String> {
    let valid = match action {
        MobileAction::Init { language } | MobileAction::Language { value: language } => {
            matches!(language.as_str(), "en" | "nl,en" | "ja,en")
        }
        MobileAction::Load { url, start } => *start <= 604_800 && local_media(url, port),
        MobileAction::Seek { seconds } => (0.0..=604_800.0).contains(seconds),
        MobileAction::Speed { value } => (0.25..=4.0).contains(value),
        MobileAction::Volume { value } => (0.0..=100.0).contains(value),
        MobileAction::Audio { value } | MobileAction::Subtitles { value } => {
            matches!(value.as_str(), "auto" | "no")
                || (value.len() <= 9
                    && value.bytes().all(|b| b.is_ascii_digit())
                    && value.parse::<u32>().is_ok_and(|id| id > 0))
        }
        MobileAction::Viewport {
            top,
            bottom,
            left,
            right,
        } => [top, bottom, left, right]
            .into_iter()
            .all(|n| (0.0..=1.0).contains(n)),
        MobileAction::Destroy
        | MobileAction::Stop
        | MobileAction::Pause { .. }
        | MobileAction::Mute { .. }
        | MobileAction::Path
        | MobileAction::Position
        | MobileAction::Buffering
        | MobileAction::Fullscreen { .. }
        | MobileAction::Background => true,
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
mod tests {
    use super::*;

    #[test]
    fn only_the_current_loopback_torrent_route_can_be_played() {
        let local = "http://127.0.0.1:4567/torrents/1/stream/3/Name%20(2).mkv";
        assert!(local_media(local, 4567));
        assert!(!local_media(local, 4568));
        for url in [
            "file:///system/etc/hosts",
            "https://example.com/",
            "http://127.0.0.1:4567@other/torrents/1/stream/3/test",
            "http://127.0.0.1:4567/torrents/1/stream/3/../other",
            "http://127.0.0.1:4567/torrents/-1/stream/3/Name",
            "http://127.0.0.1:4567/torrents/1/stream/3/Name?query",
        ] {
            assert!(!local_media(url, 4567));
        }
    }

    #[test]
    fn only_typed_player_actions_are_accepted() {
        assert!(
            serde_json::from_str::<MobileAction>(r#"{"type":"command","name":"loadfile"}"#)
                .is_err()
        );
        assert!(serde_json::from_str::<MobileAction>(r#"{"type":"audio","value":2}"#).is_err());
        assert!(validate(&MobileAction::Audio { value: "2".into() }, 1).is_ok());
        assert!(validate(
            &MobileAction::Audio {
                value: "no;quit".into()
            },
            1
        )
        .is_err());
        assert!(validate(&MobileAction::Seek { seconds: f64::NAN }, 1).is_err());
        assert!(validate(&MobileAction::Speed { value: 10.0 }, 1).is_err());
        assert!(validate(
            &MobileAction::Language {
                value: "nl,en".into()
            },
            1
        )
        .is_ok());
    }
}
