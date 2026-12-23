import {
  ArrowLeftRight, Clapperboard, Cloud, Database, FolderDown, Gauge, HardDrive, KeyRound,
  Languages, Library, ListFilter, ListVideo, MonitorPlay, Share2, Star, UsersRound
} from '@lucide/svelte';

const transfers = [
  { id: 'cache-title', label: 'Episode cache', icon: HardDrive },
  { id: 'seeding-episodes-title', label: 'Cached episodes', icon: FolderDown },
  { id: 'seeding-ratio-title', label: 'Seeding ratio', icon: Share2 },
  { id: 'upload-limit-title', label: 'Upload limit', icon: Gauge }
] as const;

export const settingsGroups = [
  {
    title: 'Account',
    sections: [
      { id: 'profile-sync', label: 'Profile sync', icon: Cloud },
      { id: 'friends-profile', label: 'Friends & profile', icon: UsersRound },
      { id: 'library-data-title', label: 'Library data', icon: Library }
    ]
  },
  {
    title: 'Playback',
    sections: [
      { id: 'quality-title', label: 'Video quality', icon: MonitorPlay },
      { id: 'subtitle-language-title', label: 'Subtitles', icon: Languages },
      { id: 'episode-markers-title', label: 'Opening & ending', icon: Clapperboard }
    ]
  },
  {
    title: 'Ratings',
    sections: [
      { id: 'rating-prompt-title', label: 'Rating prompt', icon: Star },
      { id: 'your-ratings-title', label: 'Your ratings', icon: ListFilter },
      { id: 'rating-transfer-title', label: 'MyAnimeList transfer', icon: ArrowLeftRight }
    ]
  },
  {
    title: 'Providers',
    sections: [
      { id: 'torrent-providers-title', label: 'Torrent providers', icon: ListVideo },
      { id: 'catalog-provider-order-title', label: 'Catalog providers', icon: Database },
      { id: 'myanimelist-client-id-title', label: 'MyAnimeList API', icon: KeyRound }
    ]
  },
  { title: 'Seeding & cache', sections: transfers }
] as const;

export type SettingsSectionId = (typeof settingsGroups)[number]['sections'][number]['id'];

export function isTransferSection(id: string): boolean {
  return transfers.some((section) => section.id === id);
}
