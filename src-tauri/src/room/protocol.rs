use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

use crate::torrent::MAX_ROOM_MAGNET_BYTES;

mod validation;

pub(crate) use validation::is_text;
pub use validation::{clean_name, is_playhead, validate_media, validate_participants};
pub(super) use validation::{is_clean_name, is_episode, is_ticket};

pub const ALPN: &[u8] = b"streamsplease/room/9";
pub const MAX_FRAME_BYTES: usize = 64 * 1024;
pub const MAX_PARTICIPANTS: usize = 8;
pub const MAX_DEVICES_PER_PERSON: usize = 3;
pub const MAX_QUEUE_ITEMS: usize = 20;
pub const MAX_NAME_CHARS: usize = 24;
pub const OUTBOUND_QUEUE_FRAMES: usize = 32;
pub const GUEST_RATE: Rate = Rate {
    per_second: 10,
    burst: 20,
};
pub const HOST_RATE: Rate = Rate {
    per_second: 30,
    burst: 60,
};

const DEFAULT_GUEST_NAME: &str = "Guest";
const MAX_POSITION_SECONDS: f64 = 86_400.0;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;
const PLAYBACK_SPEEDS: [f64; 5] = [1.0, 1.25, 1.5, 2.0, 0.75];

pub type EventSink = Arc<dyn Fn(RoomEvent) -> bool + Send + Sync>;

#[derive(Clone, Copy)]
pub struct Timing {
    pub online: Duration,
    pub connect: Duration,
    pub hello: Duration,
    pub silence: Duration,
    pub reconnect: Duration,
    pub farewell: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            online: Duration::from_secs(10),
            connect: Duration::from_secs(20),
            hello: Duration::from_secs(5),
            silence: Duration::from_secs(15),
            reconnect: Duration::from_secs(15),
            farewell: Duration::from_secs(1),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoomMedia {
    pub magnet: String,
    pub title: String,
    pub episode: String,
    pub slug: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anilist_id: Option<u64>,
    pub image_url: String,
    pub quality: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seeders: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QueueItem {
    pub id: u64,
    pub title: String,
    pub episode: String,
    pub slug: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anilist_id: Option<u64>,
    pub image_url: String,
    pub added_by: u32,
    pub added_by_name: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RoomStage {
    Preparing,
    Check,
    Started,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoomState {
    pub seq: u64,
    pub epoch: u64,
    pub media_seq: u64,
    pub media: Option<RoomMedia>,
    pub stage: RoomStage,
    pub playing: bool,
    pub wants_play: bool,
    pub position: f64,
    pub host_time: f64,
    pub speed: f64,
}

impl Default for RoomState {
    fn default() -> Self {
        Self {
            seq: 0,
            epoch: 0,
            media_seq: 0,
            media: None,
            stage: RoomStage::Started,
            playing: false,
            wants_play: false,
            position: 0.0,
            host_time: 0.0,
            speed: 1.0,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ParticipantPhase {
    Idle,
    Loading,
    Ready,
    Away,
    Error,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoomTransfer {
    pub peers: u32,
    pub download_mbps: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GuestStatus {
    pub epoch: u64,
    pub phase: ParticipantPhase,
    pub progress: Option<f64>,
    pub confirmed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transfer: Option<RoomTransfer>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Participant {
    pub id: u32,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub friend_code: Option<String>,
    pub host: bool,
    pub phase: ParticipantPhase,
    pub progress: Option<f64>,
    pub confirmed: bool,
    pub blocking: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transfer: Option<RoomTransfer>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CloseReason {
    Ended,
    Removed,
    Full,
    Locked,
    HostLost,
    Failed,
}

impl CloseReason {
    fn travels(self) -> bool {
        !matches!(self, Self::HostLost | Self::Failed)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PeerLeftReason {
    Left,
    Lost,
    Removed,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LinkStatus {
    Connected,
    Reconnecting,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Route {
    Direct,
    Relay,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum GuestMessage {
    Status { status: GuestStatus },
    Ping { ping_id: u64, sent_at: f64 },
    Playback { playing: bool },
    Enqueue { media: RoomMedia },
    Dequeue { item: u64 },
    Bye {},
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Welcome {
    pub self_id: u32,
    pub host_name: String,
    pub pass: String,
    pub state: RoomState,
    pub roster: Vec<Participant>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Pong {
    pub ping_id: u64,
    pub sent_at: f64,
    pub host_time: f64,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PeerPong {
    pub id: u32,
    pub ping_id: u64,
    pub sent_at: f64,
    pub host_time: f64,
}

impl PeerPong {
    pub fn message(&self) -> Pong {
        Pong {
            ping_id: self.ping_id,
            sent_at: self.sent_at,
            host_time: self.host_time,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum HostMessage {
    Welcome(Welcome),
    State { state: RoomState },
    Roster { participants: Vec<Participant> },
    Queue { items: Vec<QueueItem> },
    Pong(Pong),
    Closed { reason: CloseReason },
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum RoomOutbound {
    State { state: RoomState },
    Roster { participants: Vec<Participant> },
    Queue { items: Vec<QueueItem> },
    Pong(PeerPong),
    Status { status: GuestStatus },
    Ping { ping_id: u64, sent_at: f64 },
    Playback { playing: bool },
    Enqueue { media: RoomMedia },
    Dequeue { item: u64 },
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum RoomEvent {
    PeerJoined {
        id: u32,
        person: u32,
        name: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        friend_code: Option<String>,
    },
    PeerLeft {
        id: u32,
        reason: PeerLeftReason,
    },
    PeerStatus {
        id: u32,
        status: GuestStatus,
    },
    PeerPing {
        id: u32,
        ping_id: u64,
        sent_at: f64,
    },
    PeerPlayback {
        id: u32,
        playing: bool,
    },
    PeerEnqueue {
        id: u32,
        media: RoomMedia,
    },
    PeerDequeue {
        id: u32,
        item: u64,
    },
    InviteChanged {
        invite: String,
    },
    State {
        state: RoomState,
    },
    Roster {
        participants: Vec<Participant>,
    },
    Queue {
        items: Vec<QueueItem>,
    },
    Pong(Pong),
    Link {
        status: LinkStatus,
    },
    Route {
        id: u32,
        route: Route,
    },
    Closed {
        reason: CloseReason,
    },
}

fn encode_frame(message: &impl Serialize) -> Result<Vec<u8>, String> {
    let body = serde_json::to_vec(message).map_err(|error| error.to_string())?;
    if body.len() > MAX_FRAME_BYTES {
        return Err("The room message is too large.".into());
    }
    let mut frame = Vec::with_capacity(body.len() + 4);
    frame.extend_from_slice(&(body.len() as u32).to_be_bytes());
    frame.extend_from_slice(&body);
    Ok(frame)
}

pub async fn write_frame<W, T>(writer: &mut W, message: &T) -> Result<(), String>
where
    W: AsyncWrite + Unpin,
    T: Serialize,
{
    writer
        .write_all(&encode_frame(message)?)
        .await
        .map_err(|error| error.to_string())
}

async fn frame_length(reader: &mut (impl AsyncRead + Unpin)) -> Result<usize, String> {
    let length = reader.read_u32().await.map_err(|error| error.to_string())? as usize;
    if length > MAX_FRAME_BYTES {
        return Err(format!(
            "A room message of {length} bytes exceeds the limit."
        ));
    }
    Ok(length)
}

pub async fn read_frame<R, T>(reader: &mut R) -> Result<T, String>
where
    R: AsyncRead + Unpin,
    T: DeserializeOwned,
{
    let mut body = vec![0; frame_length(reader).await?];
    reader
        .read_exact(&mut body)
        .await
        .map_err(|error| error.to_string())?;
    serde_json::from_slice(&body).map_err(|error| error.to_string())
}

#[derive(Clone, Copy)]
pub struct Rate {
    pub per_second: u32,
    pub burst: u32,
}

pub struct TokenBucket {
    rate: Rate,
    tokens: f64,
    refilled: Instant,
}

impl TokenBucket {
    pub fn new(rate: Rate, now: Instant) -> Self {
        Self {
            rate,
            tokens: f64::from(rate.burst),
            refilled: now,
        }
    }

    pub fn allow(&mut self, now: Instant) -> bool {
        let elapsed = now.saturating_duration_since(self.refilled).as_secs_f64();
        let refilled = self.tokens + elapsed * f64::from(self.rate.per_second);
        self.tokens = refilled.min(f64::from(self.rate.burst));
        self.refilled = now;
        if self.tokens < 1.0 {
            return false;
        }
        self.tokens -= 1.0;
        true
    }
}

#[cfg(test)]
pub mod tests;
