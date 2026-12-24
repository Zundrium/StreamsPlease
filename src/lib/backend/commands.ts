import type { Channel } from '@tauri-apps/api/core';
import type { CatalogRequest } from '$lib/catalog/providers';
import type { RoomChannel, RoomOutbound } from '$lib/room/protocol';
import type {
  AddTorrentResponse,
  CatalogMedia,
  DevicePairing,
  DevicePlayback,
  EpisodeSegment,
  FriendProfile,
  FriendStatus,
  MalRating,
  MobileAction,
  ProfileLink,
  ProfileRead,
  RatingMapping,
  SocialAction,
  SocialAnswer,
  Watching,
  NyaaRelease,
  RoomHostResult,
  RoomJoinResult,
  RuntimeInfo,
  SeedingOverview,
  SeriesLinks,
  SubsPleaseScheduleResponse,
  SubsPleaseShowResponse,
  TorrentStats,
  TransferSpeeds,
  UpdateCheckResult,
  UpdateDownloadEvent
} from '$lib/types';

type Command<Args, Result> = { args: Args; result: Result };
type NoArgs = Record<string, never>;

export type BackendCommands = {
  runtime_info: Command<NoArgs, RuntimeInfo>;
  mobile_events: Command<{ onEvent: Channel<unknown> }, void>;
  mobile_player: Command<{ action: MobileAction }, unknown>;
  check_for_update: Command<NoArgs, UpdateCheckResult>;
  install_update: Command<{ onEvent: Channel<UpdateDownloadEvent> }, void>;
  add_magnet: Command<{ magnet: string; episode?: string }, AddTorrentResponse>;
  torrent_status: Command<{ id: number }, TorrentStats>;
  stream_url: Command<{ id: number; fileId: number }, string>;
  release_torrent: Command<{ id: number }, void>;
  transfer_speeds: Command<NoArgs, TransferSpeeds>;
  remove_torrent: Command<{ infoHash: string }, void>;
  seeding_overview: Command<NoArgs, SeedingOverview>;
  set_seeding_target_ratio: Command<{ ratio: number }, SeedingOverview>;
  set_seeding_upload_limit: Command<{ bytesPerSecond: number | null }, SeedingOverview>;
  export_library_file: Command<{ contents: string }, boolean>;
  import_library_file: Command<NoArgs, string | null>;
  profile_status: Command<NoArgs, ProfileLink | null>;
  profile_select: Command<{ initial: string | null }, ProfileLink | null>;
  profile_read: Command<{ id: string; device: string | null }, ProfileRead>;
  profile_write: Command<{ id: string; device: string | null; expected: string; contents: string }, boolean>;
  profile_disconnect: Command<NoArgs, void>;
  device_listen: Command<{ onEvent: RoomChannel }, void>;
  device_pair: Command<{ initial: string }, DevicePairing>;
  device_pair_stop: Command<NoArgs, void>;
  device_link: Command<{ code: string }, ProfileLink>;
  device_scan: Command<NoArgs, string | null>;
  device_remove: Command<{ device: string }, ProfileLink | null>;
  device_playing: Command<{ device: string; playback: DevicePlayback | null }, DevicePlayback | null>;
  device_pause: Command<{ device: string }, void>;
  rating_mappings: Command<{ source: 'anilist' | 'myanimelist'; ids: number[] }, RatingMapping[]>;
  export_mal_ratings: Command<{ ratings: MalRating[] }, boolean>;
  catalog_providers: Command<NoArgs, unknown>;
  catalog_media: Command<{ anilistId: number }, CatalogMedia>;
  catalog_series_links: Command<{ ids: number[] }, SeriesLinks[]>;
  episode_segments: Command<{ anilistId: number; episode: number; duration: number }, EpisodeSegment[]>;
  nyaa_search: Command<{ query: string }, NyaaRelease[]>;
  nyaa_pack_episodes: Command<{ torrentId: number; infoHash: string }, number[]>;
  catalog_request: Command<
    { provider: string; request: CatalogRequest; myAnimeListClientId?: string },
    unknown
  >;
  subsplease_schedule: Command<{ timezone: string }, SubsPleaseScheduleResponse>;
  subsplease_index: Command<NoArgs, unknown>;
  subsplease_show: Command<
    { slug: string; timezone: string; anilistId?: number; includeMetadata?: boolean },
    SubsPleaseShowResponse
  >;
  social_profile: Command<{ name: string; onEvent: RoomChannel }, FriendProfile>;
  social_update: Command<{ name: string; watching: Watching | null }, void>;
  social_online: Command<NoArgs, string>;
  social_contact: Command<{ code: string; action: SocialAction }, FriendStatus | null>;
  social_answer: Command<{ id: string; accepted: boolean }, SocialAnswer>;
  social_remove: Command<{ code: string }, void>;
  room_host: Command<{ name: string; onEvent: RoomChannel }, RoomHostResult>;
  room_join: Command<{ invite: string; name: string; onEvent: RoomChannel }, RoomJoinResult>;
  room_send: Command<{ message: RoomOutbound }, void>;
  room_remove: Command<{ id: number }, void>;
  room_lock: Command<{ locked: boolean }, void>;
  room_leave: Command<NoArgs, void>;
};

export type BackendCommand = keyof BackendCommands;
export type BackendArgs<K extends BackendCommand> = BackendCommands[K]['args'];
export type BackendResult<K extends BackendCommand> = BackendCommands[K]['result'];
export type BackendArgsTuple<K extends BackendCommand> =
  BackendArgs<K> extends NoArgs ? [args?: NoArgs] : [args: BackendArgs<K>];

export type BackendCall = <K extends BackendCommand>(
  name: K,
  ...args: BackendArgsTuple<K>
) => Promise<BackendResult<K>>;
