import {
  ArrowLeftRight, Clapperboard, ContactRound, Database, FolderDown, FileJson, Gauge, HardDrive, KeyRound,
  Languages, Library, ListFilter, ListVideo, MonitorPlay, Share2, Star, RefreshCw, Sun, UserRound, UsersRound
} from '@lucide/svelte';

export const settingsCategories = [
  { id: 'account', title: 'Account', icon: UserRound },
  { id: 'playback', title: 'Playback', icon: MonitorPlay },
  { id: 'ratings', title: 'Ratings', icon: Star },
  { id: 'providers', title: 'Providers', icon: Database },
  { id: 'seeding', title: 'Seeding & cache', icon: HardDrive }
] as const;

export type SettingsCategory = (typeof settingsCategories)[number]['id'];

export const sectionIcons = {
  'friends-profile': UsersRound,
  'library-profiles-title': ContactRound,
  'library-data-title': Library,
  'app-updates-title': RefreshCw,
  'quality-title': MonitorPlay,
  'hdr-title': Sun,
  'subtitle-language-title': Languages,
  'episode-markers-title': Clapperboard,
  'rating-prompt-title': Star,
  'rating-transfer-title': ArrowLeftRight,
  'your-ratings-title': ListFilter,
  'provider-config-title': FileJson,
  'torrent-providers-title': ListVideo,
  'myanimelist-client-id-title': KeyRound,
  'catalog-provider-order-title': Database,
  'cache-title': HardDrive,
  'seeding-ratio-title': Share2,
  'upload-limit-title': Gauge,
  'seeding-episodes-title': FolderDown
};
