use super::*;

#[test]
fn hdr_is_a_typed_switch_and_cannot_override_player_options() {
    let enabled = r#"{"type":"init","language":"en","hdr":true}"#;
    let action: MobileAction = serde_json::from_str(enabled).unwrap();
    assert!(matches!(action, MobileAction::Init { hdr: true, .. }));
    assert!(validate(&action, 1234).is_ok());
    for bad in [r#""yes""#, "1", "null", r#"true,"vo":"gpu""#] {
        assert!(serde_json::from_str::<MobileAction>(&enabled.replace("true", bad)).is_err());
    }
}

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
        serde_json::from_str::<MobileAction>(r#"{"type":"command","name":"loadfile"}"#).is_err()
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
}

#[test]
fn validates_seek_speed_and_subtitle_languages() {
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

#[test]
fn rejects_invalid_commands_before_reaching_android() {
    for invalid in [
        r#"{"type":"viewport","top":0.0,"bottom":0.0,"left":1.1,"right":0.0}"#,
        r#"{"type":"volume","value":-1.0}"#,
        r#"{"type":"subtitles","value":"0"}"#,
        r#"{"type":"audio","value":"0000000001"}"#,
        r#"{"type":"init","language":"en,fr"}"#,
        r#"{"type":"load","start":604801,"url":"http://127.0.0.1:1234/torrents/1/stream/2/a.mkv"}"#,
    ] {
        let action: MobileAction = serde_json::from_str(invalid).unwrap();
        assert!(validate(&action, 1234).is_err(), "{invalid}");
    }
}
