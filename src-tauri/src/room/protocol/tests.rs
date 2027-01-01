use serde_json::{json, Value};

use super::{
    validation::{validate_queue, validate_state, validate_status},
    *,
};

pub const MAGNET: &str = "magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel";

pub fn media() -> RoomMedia {
    RoomMedia {
        magnet: MAGNET.into(),
        title: "Sintel".into(),
        episode: "01".into(),
        slug: "sintel".into(),
        anilist_id: Some(7),
        image_url: "https://s4.anilist.co/sintel.jpg".into(),
        quality: "1080".into(),
        seeders: None,
    }
}

pub fn state() -> RoomState {
    RoomState {
        seq: 3,
        epoch: 2,
        media_seq: 1,
        media: Some(media()),
        stage: RoomStage::Started,
        playing: true,
        wants_play: true,
        position: 12.5,
        host_time: 1_800_000_000_000.0,
        speed: 1.25,
    }
}

pub fn queue_item(id: u64) -> QueueItem {
    QueueItem {
        id,
        title: "Sintel".into(),
        episode: "02".into(),
        slug: "sintel".into(),
        anilist_id: Some(7),
        image_url: String::new(),
        added_by: 1,
        added_by_name: "Alice".into(),
    }
}

pub fn participant(id: u32, name: &str) -> Participant {
    Participant {
        id,
        name: name.into(),
        friend_code: None,
        host: id == 0,
        phase: ParticipantPhase::Ready,
        progress: None,
        transfer: None,
        confirmed: false,
        blocking: false,
    }
}

fn parse<T: DeserializeOwned>(value: Value) -> Result<T, serde_json::Error> {
    serde_json::from_value(value)
}

#[tokio::test]
async fn frames_round_trip() {
    let message = HostMessage::State { state: state() };
    let mut wire = Vec::new();
    write_frame(&mut wire, &message).await.unwrap();

    let read: HostMessage = read_frame(&mut wire.as_slice()).await.unwrap();

    assert_eq!(read, message);
    assert_eq!(wire[..4], ((wire.len() - 4) as u32).to_be_bytes());
}

#[tokio::test]
async fn oversized_frames_are_rejected_before_the_body_is_read() {
    let header = ((MAX_FRAME_BYTES + 1) as u32).to_be_bytes();
    let error = read_frame::<_, HostMessage>(&mut &header[..])
        .await
        .unwrap_err();
    assert!(error.contains("exceeds the limit"), "{error}");
}

#[tokio::test]
async fn oversized_messages_are_rejected_before_writing() {
    let huge = HostMessage::Welcome(Welcome {
        self_id: 1,
        host_name: "x".repeat(MAX_FRAME_BYTES),
        pass: String::new(),
        state: RoomState::default(),
        roster: Vec::new(),
    });
    assert!(write_frame(&mut Vec::new(), &huge).await.is_err());
}

#[tokio::test]
async fn truncated_and_malformed_frames_are_rejected() {
    let mut wire = Vec::new();
    write_frame(&mut wire, &GuestMessage::Bye {}).await.unwrap();
    let truncated = &wire[..wire.len() - 1];
    assert!(read_frame::<_, GuestMessage>(&mut &truncated[..])
        .await
        .is_err());

    let mut garbage = 3u32.to_be_bytes().to_vec();
    garbage.extend_from_slice(b"{]}");
    assert!(read_frame::<_, GuestMessage>(&mut garbage.as_slice())
        .await
        .is_err());
}

#[test]
fn state_wire_shape_matches_the_frontend_contract() {
    let state_json = serde_json::to_value(state()).unwrap();
    assert_eq!(state_json["mediaSeq"], 1);
    assert_eq!(state_json["wantsPlay"], true);
    assert_eq!(state_json["stage"], "started");
    assert_eq!(state_json["hostTime"], 1_800_000_000_000.0);
    assert_eq!(state_json["media"]["anilistId"], 7);
    assert_eq!(
        state_json["media"]["imageUrl"],
        "https://s4.anilist.co/sintel.jpg"
    );
}

#[test]
fn media_omits_an_unknown_anilist_id() {
    let without_id = RoomMedia {
        anilist_id: None,
        ..media()
    };
    assert!(serde_json::to_value(without_id)
        .unwrap()
        .get("anilistId")
        .is_none());
}

#[test]
fn peer_pings_use_the_frontend_event_fields() {
    assert_eq!(
        serde_json::to_value(RoomEvent::PeerPing {
            id: 2,
            ping_id: 5,
            sent_at: 10.0
        })
        .unwrap(),
        json!({ "type": "peerPing", "id": 2, "pingId": 5, "sentAt": 10.0 })
    );
}

#[test]
fn host_loss_uses_the_frontend_close_reason() {
    assert_eq!(
        serde_json::to_value(RoomEvent::Closed {
            reason: CloseReason::HostLost
        })
        .unwrap(),
        json!({ "type": "closed", "reason": "hostLost" })
    );
}

#[test]
fn a_frontend_pong_addresses_one_peer() {
    assert_eq!(
        parse::<RoomOutbound>(
            json!({ "type": "pong", "id": 1, "pingId": 2, "sentAt": 3, "hostTime": 4 })
        )
        .unwrap(),
        RoomOutbound::Pong(PeerPong {
            id: 1,
            ping_id: 2,
            sent_at: 3.0,
            host_time: 4.0
        })
    );
}

fn ready_status() -> Value {
    json!({
        "type": "status",
        "status": { "epoch": 1, "phase": "ready", "progress": null, "confirmed": false }
    })
}

#[test]
fn each_side_only_parses_the_other_sides_messages() {
    let roster = json!({ "type": "roster", "participants": [] });
    let playback = json!({ "type": "playback", "playing": false });
    for message in [playback, ready_status()] {
        assert!(parse::<GuestMessage>(message.clone()).is_ok());
        assert!(parse::<HostMessage>(message).is_err());
    }
    assert!(parse::<HostMessage>(roster.clone()).is_ok());
    assert!(parse::<GuestMessage>(roster).is_err());
}

#[test]
fn unknown_types_and_fields_are_rejected() {
    assert!(parse::<GuestMessage>(json!({ "type": "chat", "text": "hi" })).is_err());
    assert!(parse::<GuestMessage>(json!({ "type": "bye", "extra": 1 })).is_err());
    let seek = json!({ "type": "playback", "playing": false, "position": 3 });
    assert!(parse::<GuestMessage>(seek).is_err());
}

#[test]
fn invalid_nested_status_fields_are_rejected() {
    for (field, value) in [
        ("extra", json!(1)),
        ("phase", json!("sleeping")),
        ("epoch", json!(-1)),
    ] {
        let mut message = ready_status();
        message["status"][field] = value;
        assert!(parse::<GuestMessage>(message).is_err(), "{field}");
    }
}

#[test]
fn names_are_cleaned() {
    assert_eq!(clean_name("  Alice\u{0007}\n  B  "), "Alice B");
    assert_eq!(clean_name("\u{0000}\t"), "Guest");
    assert_eq!(clean_name(&"é".repeat(40)), "é".repeat(24));
    assert!(is_clean_name("Alice B"));
    assert!(!is_clean_name(" Alice"));
    assert!(!is_clean_name(""));
}

#[test]
fn valid_media_can_omit_artwork_or_an_anilist_id() {
    assert!(validate_media(&media()).is_ok());
    assert!(validate_media(&RoomMedia {
        image_url: "/poster.png".into(),
        anilist_id: None,
        ..media()
    })
    .is_ok());
    assert!(validate_media(&RoomMedia {
        image_url: String::new(),
        ..media()
    })
    .is_ok());
}

fn reject_media(change: impl FnOnce(&mut RoomMedia)) {
    let mut invalid = media();
    change(&mut invalid);
    assert!(validate_media(&invalid).is_err(), "{invalid:?}");
}

#[test]
fn media_requires_a_bounded_magnet() {
    reject_media(|item| item.magnet = "https://example.com/video.mkv".into());
    reject_media(|item| item.magnet = "magnet:?xt=urn:btih:0123".into());
}

#[test]
fn room_limit_is_stricter_than_local_playback() {
    let mut item = media();
    item.magnet
        .push_str(&"a".repeat(MAX_ROOM_MAGNET_BYTES - MAGNET.len()));
    assert!(validate_media(&item).is_ok());
    item.magnet.push('a');
    assert!(crate::torrent::validate_magnet(&item.magnet).is_ok());
    assert!(validate_media(&item).is_err());
}

#[test]
fn invalid_media_metadata_is_rejected() {
    reject_media(|item| item.title.clear());
    reject_media(|item| item.title = "a".repeat(201));
    reject_media(|item| item.title = "line\nbreak".into());
    reject_media(|item| item.episode = "1".repeat(17));
    reject_media(|item| item.slug = "Not_A_Slug".into());
    reject_media(|item| item.quality = "123456789".into());
    reject_media(|item| item.anilist_id = Some(0));
}

#[test]
fn unsafe_image_urls_are_rejected() {
    for url in [
        "http://example.com/a.jpg",
        "//example.com/a.jpg",
        "https://example.com/a b.jpg",
        "https://192.168.1.1/a.jpg",
        "https://127.1/a.jpg",
        "https://localhost/a.jpg",
        "https://[::1]/a.jpg",
    ] {
        reject_media(|item| item.image_url = url.into());
    }
}

fn reject_state(mut value: RoomState, change: impl FnOnce(&mut RoomState)) {
    change(&mut value);
    assert!(validate_state(&value).is_err(), "{value:?}");
}

#[test]
fn state_numbers_must_be_finite_and_in_range() {
    assert!(validate_state(&state()).is_ok());
    reject_state(state(), |value| value.seq = MAX_SAFE_INTEGER + 1);
    for position in [-1.0, 86_401.0, f64::NAN] {
        reject_state(state(), |value| value.position = position);
    }
    reject_state(state(), |value| value.host_time = f64::INFINITY);
    reject_state(state(), |value| value.speed = 3.0);
}

#[test]
fn the_room_stage_must_match_playback_and_media() {
    assert!(validate_state(&RoomState::default()).is_ok());
    reject_state(state(), |value| value.media = None);
    reject_state(state(), |value| value.stage = RoomStage::Check);
    reject_state(RoomState::default(), |value| {
        value.stage = RoomStage::Preparing
    });
}

#[test]
fn status_progress_is_optional_and_bounded() {
    let status = |progress| GuestStatus {
        epoch: 1,
        phase: ParticipantPhase::Loading,
        progress,
        confirmed: false,
        transfer: None,
    };
    assert!(validate_status(&status(Some(0.4))).is_ok());
    assert!(validate_status(&status(None)).is_ok());
    assert!(validate_status(&status(Some(1.5))).is_err());
}

#[test]
fn room_counts_are_unsigned_and_transfer_fields_are_strict() {
    let mut value = serde_json::to_value(media()).unwrap();
    value["seeders"] = json!(0);
    let parsed = serde_json::from_value::<RoomMedia>(value.clone()).unwrap();
    assert_eq!(parsed.seeders, Some(0));
    value["seeders"] = json!(-1);
    assert!(serde_json::from_value::<RoomMedia>(value).is_err());
    let invalid = json!({"peers": -1, "downloadMbps": 0.1});
    assert!(serde_json::from_value::<RoomTransfer>(invalid).is_err());
    let extra = json!({"peers": 2, "downloadMbps": 1.5, "address": "local"});
    assert!(serde_json::from_value::<RoomTransfer>(extra).is_err());
}

fn transfer_status(speed: f64) -> GuestStatus {
    GuestStatus {
        epoch: 1,
        phase: ParticipantPhase::Loading,
        progress: None,
        confirmed: false,
        transfer: Some(RoomTransfer {
            peers: 3,
            download_mbps: speed,
        }),
    }
}

#[test]
fn transfer_rates_are_checked_on_guest_updates_and_rosters() {
    let mut person = participant(1, "Alice");
    for speed in [0.0, 0.25, 12.5, -0.5, f64::NAN, 1_000_001.0] {
        let valid = (0.0..=1_000_000.0).contains(&speed);
        let status = transfer_status(speed);
        assert_eq!(validate_status(&status).is_ok(), valid);
        person.transfer = status.transfer;
        let roster = std::slice::from_ref(&person);
        assert_eq!(validate_participants(roster).is_ok(), valid);
    }
    person.phase = ParticipantPhase::Away;
    person.transfer = transfer_status(1.0).transfer;
    assert!(validate_participants(&[person]).is_err());
}

#[test]
fn a_roster_has_bounded_unique_and_valid_participants() {
    let roster = vec![participant(0, "Host"), participant(1, "Alice")];
    assert!(validate_participants(&roster).is_ok());
    assert!(validate_participants(&[participant(1, "Alice"), participant(1, "Bob")]).is_err());
    assert!(validate_participants(&[participant(1, " Alice ")]).is_err());
    assert!(validate_participants(&[Participant {
        host: true,
        ..participant(1, "Alice")
    }])
    .is_err());
    let crowd: Vec<_> = (0..9).map(|id| participant(id, "Guest")).collect();
    assert!(validate_participants(&crowd).is_err());
}

fn largest_item(id: u64) -> QueueItem {
    QueueItem {
        title: "語".repeat(200),
        episode: "語".repeat(16),
        slug: "a".repeat(120),
        anilist_id: Some(MAX_SAFE_INTEGER),
        image_url: format!("https://{}", "語".repeat(492)),
        added_by: u32::MAX,
        added_by_name: "😀".repeat(MAX_NAME_CHARS),
        ..queue_item(MAX_SAFE_INTEGER - id)
    }
}

#[tokio::test]
async fn the_largest_valid_queue_fits_in_one_frame() {
    let items: Vec<_> = (0..MAX_QUEUE_ITEMS as u64).map(largest_item).collect();
    assert!(validate_queue(&items).is_ok());
    let message = HostMessage::Queue {
        items: items.clone(),
    };
    assert!(write_frame(&mut Vec::new(), &message).await.is_ok());

    let mut long = items;
    long.push(queue_item(1));
    assert!(validate_queue(&long).is_err());
    assert!(validate_queue(&[queue_item(1), queue_item(1)]).is_err());
}

fn reject_queue_item(change: impl FnOnce(&mut QueueItem)) {
    let mut item = queue_item(1);
    change(&mut item);
    assert!(
        validate_queue(std::slice::from_ref(&item)).is_err(),
        "{item:?}"
    );
}

#[test]
fn queue_metadata_is_validated() {
    reject_queue_item(|item| item.title.clear());
    reject_queue_item(|item| item.added_by_name = " Alice".into());
    reject_queue_item(|item| item.image_url = "http://example.com/a.jpg".into());
}

fn welcome(self_id: u32, host_name: &str, pass: &str) -> HostMessage {
    HostMessage::Welcome(Welcome {
        self_id,
        host_name: host_name.into(),
        pass: pass.into(),
        state: RoomState::default(),
        roster: vec![participant(0, "Host")],
    })
}

#[test]
fn welcome_requires_a_valid_name_and_pass_even_for_the_host_device() {
    let ticket = crate::room::new_ticket();
    assert!(welcome(1, "Host", &ticket).validate().is_ok());
    assert!(welcome(0, "Host", &ticket).validate().is_ok());
    assert!(welcome(1, "Host\u{0007}", &ticket).validate().is_err());
    assert!(welcome(1, "Host", "bad").validate().is_err());
}

#[test]
fn host_messages_reject_local_close_reasons_and_negative_timestamps() {
    let closed = |reason| HostMessage::Closed { reason };
    assert!(closed(CloseReason::Locked).validate().is_ok());
    assert!(closed(CloseReason::HostLost).validate().is_err());
    assert!(HostMessage::Pong(Pong {
        ping_id: 1,
        sent_at: -1.0,
        host_time: 0.0
    })
    .validate()
    .is_err());
}

#[test]
fn token_bucket_allows_a_burst_then_the_steady_rate() {
    let start = Instant::now();
    let mut bucket = TokenBucket::new(GUEST_RATE, start);

    assert!((0..20).all(|_| bucket.allow(start)));
    assert!(!bucket.allow(start));
    assert!(bucket.allow(start + Duration::from_millis(100)));
    assert!(!bucket.allow(start + Duration::from_millis(100)));

    let later = start + Duration::from_secs(60);
    assert!((0..20).all(|_| bucket.allow(later)));
    assert!(!bucket.allow(later));
}

fn welcome_json() -> Value {
    json!({
        "type": "welcome",
        "selfId": 2,
        "hostName": "Jo",
        "pass": crate::room::new_ticket(),
        "state": state(),
        "roster": [participant(0, "Jo")]
    })
}

fn pong_json() -> Value {
    json!({"type": "pong", "pingId": 3, "sentAt": 5.0, "hostTime": 6.0})
}

#[test]
fn welcome_and_pong_keep_their_flat_fields_and_reject_unknown_fields() {
    for mut fields in [welcome_json(), pong_json()] {
        let parsed = parse::<HostMessage>(fields.clone()).unwrap();
        parsed.validate().unwrap();
        assert_eq!(serde_json::to_value(parsed).unwrap(), fields);
        fields["extra"] = json!(1);
        assert!(parse::<HostMessage>(fields).is_err());
    }
}

#[test]
fn a_peer_pong_strips_only_the_recipient_id() {
    let pong = pong_json();
    let mut outbound = pong.clone();
    outbound["id"] = json!(2);
    let RoomOutbound::Pong(peer) = parse(outbound.clone()).unwrap() else {
        panic!()
    };
    assert_eq!(
        serde_json::to_value(RoomEvent::Pong(peer.message())).unwrap(),
        pong
    );
    outbound["extra"] = json!(1);
    assert!(parse::<RoomOutbound>(outbound).is_err());
}
