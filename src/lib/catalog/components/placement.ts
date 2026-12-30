import { ListChecks, ListPlus, MonitorPlay, Play } from '@lucide/svelte';
import type { Placement } from '$lib/social/queue-actions';

export const placementButtons: Record<Placement, { icon: typeof Play; label: string }> = {
  play: { icon: Play, label: 'Play' },
  queue: { icon: ListPlus, label: 'Add to queue' },
  queued: { icon: ListChecks, label: 'In queue' },
  current: { icon: MonitorPlay, label: 'In the player' }
};
