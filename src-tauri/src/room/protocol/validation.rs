use std::collections::HashSet;

use iroh::PublicKey;
use reqwest::Url;

use super::{
    GuestMessage, GuestStatus, HostMessage, Participant, ParticipantPhase, Pong, QueueItem,
    RoomMedia, RoomOutbound, RoomStage, RoomState, RoomTransfer, Welcome, DEFAULT_GUEST_NAME,
    MAX_NAME_CHARS, MAX_PARTICIPANTS, MAX_POSITION_SECONDS, MAX_QUEUE_ITEMS, MAX_ROOM_MAGNET_BYTES,
    MAX_SAFE_INTEGER, PLAYBACK_SPEEDS,
};
use crate::{
    room::invite::parse_friend,
    torrent::{link::network::is_public_host, magnet_info_hash, validate_magnet},
};

pub(in crate::room) fn is_ticket(ticket: &str) -> bool {
    PublicKey::from_z32(ticket).is_ok()
}

fn unsafe_character(character: char) -> bool {
    character.is_control()
        || matches!(character, '\u{feff}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}

pub fn clean_name(input: &str) -> String {
    let spaced = input.replace(unsafe_character, " ");
    let collapsed = spaced.split_whitespace().collect::<Vec<_>>().join(" ");
    let cut: String = collapsed.chars().take(MAX_NAME_CHARS).collect();
    match cut.trim() {
        "" => DEFAULT_GUEST_NAME.to_string(),
        name => name.to_string(),
    }
}

pub(in crate::room) fn is_clean_name(name: &str) -> bool {
    clean_name(name) == name
}

pub(crate) fn is_text(value: &str, max_units: usize) -> bool {
    value.encode_utf16().count() <= max_units && !value.chars().any(unsafe_character)
}

fn is_public_image(value: &str) -> bool {
    value.starts_with("https://")
        && Url::parse(value).is_ok_and(|url| url.host_str().is_some_and(is_public_host))
}

fn is_image_url(value: &str) -> bool {
    let local = value.starts_with('/') && !value.starts_with("//");
    value.is_empty()
        || (is_text(value, 500)
            && !value.chars().any(char::is_whitespace)
            && (is_public_image(value) || local))
}

fn is_slug(value: &str) -> bool {
    value
        .bytes()
        .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

fn validate_count(value: u64) -> Result<(), String> {
    if value <= MAX_SAFE_INTEGER {
        Ok(())
    } else {
        Err("A room counter is out of range.".into())
    }
}

fn validate_clock_time(value: f64) -> Result<(), String> {
    if value.is_finite() && (0.0..=MAX_SAFE_INTEGER as f64).contains(&value) {
        Ok(())
    } else {
        Err("A room timestamp is out of range.".into())
    }
}

fn validate_progress(progress: Option<f64>) -> Result<(), String> {
    match progress {
        Some(value) if !value.is_finite() || !(0.0..=1.0).contains(&value) => {
            Err("The loading progress is out of range.".into())
        }
        _ => Ok(()),
    }
}

fn validate_room_magnet(magnet: &str) -> Result<(), String> {
    if magnet.len() > MAX_ROOM_MAGNET_BYTES
        || magnet != magnet.trim()
        || !is_text(magnet, usize::MAX)
    {
        return Err("The room magnet link is invalid.".into());
    }
    validate_magnet(magnet)?;
    magnet_info_hash(magnet).map(|_| ())
}

pub(in crate::room) fn is_episode(
    title: &str,
    episode: &str,
    slug: &str,
    anilist_id: Option<u64>,
    image_url: &str,
) -> bool {
    !title.is_empty()
        && is_text(title, 200)
        && is_text(episode, 16)
        && is_text(slug, 120)
        && is_slug(slug)
        && is_image_url(image_url)
        && anilist_id.is_none_or(|id| id > 0 && id <= MAX_SAFE_INTEGER)
}

pub fn validate_media(media: &RoomMedia) -> Result<(), String> {
    validate_room_magnet(&media.magnet)?;
    let valid = is_episode(
        &media.title,
        &media.episode,
        &media.slug,
        media.anilist_id,
        &media.image_url,
    ) && is_text(&media.quality, 8);
    if valid {
        Ok(())
    } else {
        Err("The room media is invalid.".into())
    }
}

impl QueueItem {
    fn valid(&self) -> bool {
        validate_count(self.id).is_ok()
            && is_clean_name(&self.added_by_name)
            && is_episode(
                &self.title,
                &self.episode,
                &self.slug,
                self.anilist_id,
                &self.image_url,
            )
    }
}

pub(super) fn validate_queue(items: &[QueueItem]) -> Result<(), String> {
    let mut ids = HashSet::new();
    if items.len() <= MAX_QUEUE_ITEMS
        && items.iter().all(|item| ids.insert(item.id) && item.valid())
    {
        Ok(())
    } else {
        Err("The room queue is invalid.".into())
    }
}

pub fn is_playhead(position: f64, speed: f64) -> bool {
    (0.0..=MAX_POSITION_SECONDS).contains(&position) && PLAYBACK_SPEEDS.contains(&speed)
}

pub(super) fn validate_state(state: &RoomState) -> Result<(), String> {
    validate_count(state.seq)?;
    validate_count(state.epoch)?;
    validate_count(state.media_seq)?;
    validate_clock_time(state.host_time)?;
    if let Some(media) = &state.media {
        validate_media(media)?;
    }
    if !valid_playback(state) {
        return Err("The room state is invalid.".into());
    }
    Ok(())
}

fn valid_playback(state: &RoomState) -> bool {
    is_playhead(state.position, state.speed)
        && (state.stage == RoomStage::Started || state.media.is_some())
        && (!state.playing || (state.media.is_some() && state.stage == RoomStage::Started))
}

fn valid_transfer(phase: ParticipantPhase, transfer: &Option<RoomTransfer>) -> bool {
    transfer.as_ref().is_none_or(|stats| {
        matches!(phase, ParticipantPhase::Loading | ParticipantPhase::Ready)
            && (0.0..=1_000_000.0).contains(&stats.download_mbps)
    })
}

pub(super) fn validate_status(status: &GuestStatus) -> Result<(), String> {
    validate_count(status.epoch)?;
    if !valid_transfer(status.phase, &status.transfer) {
        return Err("Invalid room transfer stats".into());
    }
    validate_progress(status.progress)
}

impl Participant {
    fn valid_in(&self, devices: &mut HashSet<PublicKey>) -> bool {
        self.host == (self.id == 0)
            && is_clean_name(&self.name)
            && self
                .friend_code
                .as_ref()
                .is_none_or(|code| parse_friend(code).is_ok_and(|addr| devices.insert(addr.id)))
            && validate_progress(self.progress).is_ok()
            && valid_transfer(self.phase, &self.transfer)
    }
}

pub fn validate_participants(participants: &[Participant]) -> Result<(), String> {
    let mut ids = HashSet::new();
    let mut devices = HashSet::new();
    let valid = participants.len() <= MAX_PARTICIPANTS
        && participants
            .iter()
            .all(|person| ids.insert(person.id) && person.valid_in(&mut devices));
    if valid {
        Ok(())
    } else {
        Err("The room roster is invalid.".into())
    }
}

fn validate_ping(ping_id: u64, sent_at: f64) -> Result<(), String> {
    validate_count(ping_id)?;
    validate_clock_time(sent_at)
}

impl Pong {
    fn validate(&self) -> Result<(), String> {
        validate_ping(self.ping_id, self.sent_at)?;
        validate_clock_time(self.host_time)
    }
}

impl Welcome {
    fn validate(&self) -> Result<(), String> {
        if !is_clean_name(&self.host_name) || !is_ticket(&self.pass) {
            return Err("The welcome is invalid.".into());
        }
        validate_state(&self.state)?;
        validate_participants(&self.roster)
    }
}

impl HostMessage {
    pub fn validate(&self) -> Result<(), String> {
        match self {
            Self::Welcome(welcome) => welcome.validate(),
            Self::State { state } => validate_state(state),
            Self::Roster { participants } => validate_participants(participants),
            Self::Queue { items } => validate_queue(items),
            Self::Pong(pong) => pong.validate(),
            Self::Closed { reason } if reason.travels() => Ok(()),
            Self::Closed { .. } => Err("The close reason is invalid.".into()),
        }
    }
}

impl GuestMessage {
    pub fn validate(&self) -> Result<(), String> {
        match self {
            Self::Bye {} | Self::Playback { .. } => Ok(()),
            Self::Enqueue { media } => validate_media(media),
            Self::Dequeue { item } => validate_count(*item),
            Self::Status { status } => validate_status(status),
            Self::Ping { ping_id, sent_at } => validate_ping(*ping_id, *sent_at),
        }
    }
}

impl RoomOutbound {
    pub fn validate(&self) -> Result<(), String> {
        match self {
            Self::State { state } => validate_state(state),
            Self::Roster { participants } => validate_participants(participants),
            Self::Queue { items } => validate_queue(items),
            Self::Pong(reply) => reply.message().validate(),
            Self::Status { status } => validate_status(status),
            Self::Ping { ping_id, sent_at } => validate_ping(*ping_id, *sent_at),
            Self::Playback { .. } => Ok(()),
            Self::Enqueue { media } => validate_media(media),
            Self::Dequeue { item } => validate_count(*item),
        }
    }
}
