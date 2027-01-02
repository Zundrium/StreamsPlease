import type { Channel } from '@tauri-apps/api/core';
import type { CatalogRequest } from '$lib/catalog/providers';
import type { RoomChannel, RoomOutbound } from '$lib/room/protocol';
import type {
  AddTorrentResponse,
  ProviderConfig,
  ProviderOffer,
  SearchRelease,
  SeedingOverview,
  TorrentLink,
  TorrentStats,
  TransferSpeeds
} from '$lib/torrent/types';
import type {
  CatalogMedia,
  SeriesLinks,
  ScheduleResponse,
  ShowDetails
} from '$lib/catalog/types';
import type { DevicePairing, DevicePlayback, DeviceProfile, DeviceReport, ProfileLink, ProfileRead } from '$lib/sync/types';
import type { EpisodeSegment } from '$lib/player/types';
import type { HdrFormat } from '$lib/player/hdr';
import type { FriendProfile, FriendStatus, SocialAction, SocialAnswer, Watching } from '$lib/social/types';
import type { MalRating, RatingMapping } from '$lib/ratings/types';
import type { MobileAction } from '$lib/player/android/actions';
import type { RoomHostResult, RoomJoinResult } from '$lib/room/results';
import type { NearbyTarget } from '$lib/nearby/types';
import type { RuntimeInfo } from '$lib/backend/runtime';
import type { VpnDraft, VpnOffer, VpnStatus } from '$lib/vpn/types';
import type { UpdateCheckResult, UpdateDownloadEvent } from '$lib/updates/types';

type Command<Args, Result> = { args: Args; result: Result };
type NoArgs = Record<string, never>;

export type BackendCommands = {
  runtime_info: Command<NoArgs, RuntimeInfo>;
  hdr_formats: Command<NoArgs, HdrFormat[]>;
  is_television: Command<NoArgs, boolean>;
  window_fullscreen: Command<{ value: boolean }, void>;
  mobile_events: Command<{ onEvent: Channel<unknown> }, void>;
  mobile_player: Command<{ action: MobileAction }, unknown>;
  check_for_update: Command<NoArgs, UpdateCheckResult>;
  install_update: Command<{ onEvent: Channel<UpdateDownloadEvent> }, void>;
  add_magnet: Command<{ magnet: string; episode?: string; requestId?: number }, AddTorrentResponse | null>;
  cancel_magnet: Command<{ requestId: number }, void>;
  torrent_link: Command<{ link: string }, TorrentLink>;
  torrent_status: Command<{ id: number; fileId: number }, TorrentStats>;
  stream_url: Command<{ id: number; fileId: number }, string>;
  release_torrent: Command<{ id: number }, void>;
  reconnect_torrent: Command<{ id: number }, void>;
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
  nearby_browse: Command<{ session: string; onEvent: RoomChannel }, void>;
  nearby_stop: Command<{ session: string }, void>;
  nearby_confirm: Command<{ request: string; accept: boolean }, void>;
  device_nearby: Command<NearbyTarget, ProfileLink>;
  device_pair: Command<{ initial: string; onNearby: RoomChannel }, DevicePairing>;
  device_pair_renew: Command<{ initial: string }, DevicePairing>;
  device_pair_stop: Command<NoArgs, void>;
  device_link: Command<{ code: string }, ProfileLink>;
  device_scan: Command<NoArgs, string | null>;
  device_remove: Command<{ device: string }, ProfileLink | null>;
  device_group: Command<{ device: string }, ProfileLink | null>;
  device_playing: Command<{ device: string; playback: DevicePlayback | null; profile: DeviceProfile }, DeviceReport>;
  device_pause: Command<{ device: string; profile: DeviceProfile }, void>;
  device_join: Command<{ device: string; profile: DeviceProfile }, void>;
  device_answer: Command<{ device: string; invite: string | null }, void>;
  device_provider_offer: Command<{ device: string }, ProviderOffer | null>;
  device_provider_copy: Command<{ device: string }, ProviderConfig>;
  device_vpn_offer: Command<{ device: string }, VpnOffer | null>;
  device_vpn_copy: Command<{ device: string }, VpnStatus>;
  vpn_status: Command<NoArgs, VpnStatus>;
  vpn_set: Command<{ draft: VpnDraft }, VpnStatus>;
  vpn_choose: Command<NoArgs, VpnDraft | null>;
  vpn_enable: Command<{ enabled: boolean }, VpnStatus>;
  vpn_remove: Command<NoArgs, VpnStatus>;
  rating_mappings: Command<{ source: 'anilist' | 'myanimelist'; ids: number[] }, RatingMapping[]>;
  export_mal_ratings: Command<{ ratings: MalRating[] }, boolean>;
  catalog_providers: Command<NoArgs, unknown>;
  catalog_media: Command<{ anilistId: number }, CatalogMedia>;
  catalog_popular: Command<{ request: { series: boolean; genre?: string; skip: number } }, unknown>;
  catalog_titles: Command<{ id: string; series: boolean }, unknown>;
  catalog_series_links: Command<{ ids: number[] }, SeriesLinks[]>;
  episode_segments: Command<{ anilistId: number; episode: number; duration: number }, EpisodeSegment[]>;
  provider_config: Command<NoArgs, ProviderConfig | null>;
  provider_config_set: Command<{ url: string }, ProviderConfig>;
  provider_config_choose: Command<NoArgs, ProviderConfig | null>;
  provider_config_can_choose: Command<NoArgs, boolean>;
  provider_config_refresh: Command<NoArgs, ProviderConfig>;
  provider_config_remove: Command<NoArgs, null>;
  provider_search: Command<{ provider: string; query: string }, SearchRelease[]>;
  provider_pack_episodes: Command<{ provider: string; torrentId: string; infoHash: string }, number[]>;
  provider_release_page: Command<{ magnet: string }, string | null>;
  provider_open_release: Command<{ magnet: string }, null>;
  catalog_request: Command<
    { provider: string; request: CatalogRequest; myAnimeListClientId?: string },
    unknown
  >;
  provider_schedule: Command<{ provider: string; timezone: string }, ScheduleResponse>;
  provider_index: Command<{ provider: string }, unknown>;
  provider_show: Command<
    { page: string; timezone: string; anilistId?: number; includeMetadata?: boolean },
    ShowDetails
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
  room_pass: Command<{ guest: string | null }, string>;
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
