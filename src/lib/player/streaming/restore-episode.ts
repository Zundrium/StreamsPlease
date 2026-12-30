import type { MpvCommands } from '$lib/player/mpv/client';
import type { MpvTrack } from '$lib/player/mpv/tracks';
import type { PlaybackState } from '$lib/player/types';
import type { CurrentTorrent } from '$lib/torrent/types';
import { episodeMediaUrl } from '$lib/player/streaming/open-episode';

export interface EpisodeSnapshot {
  torrent: CurrentTorrent;
  playback: PlaybackState;
  tracks: MpvTrack[];
}

type RestoreCommands = Pick<MpvCommands, 'seek' | 'setNumber' | 'setFlag' | 'selectTrack'>;

export interface RestoreEpisodeDeps {
  current: () => CurrentTorrent | null;
  streamUrl: (torrent: CurrentTorrent) => Promise<string>;
  loadAndWait: (url: string, expectedPath: string) => Promise<void>;
  commit: (snapshot: EpisodeSnapshot) => void;
  run: (operation: (player: RestoreCommands) => Promise<void>) => Promise<void>;
}

export async function restoreEpisode(snapshot: EpisodeSnapshot, reload: boolean, deps: RestoreEpisodeDeps) {
  const active = () => deps.current() === snapshot.torrent;
  if (!active()) return;
  if (reload) {
    const url = await deps.streamUrl(snapshot.torrent);
    if (!active()) return;
    await deps.loadAndWait(episodeMediaUrl(url, snapshot.torrent), url);
    if (!active()) return;
  }
  deps.commit(snapshot);
  if (reload) await deps.run(player => restoreControls(player, snapshot, active));
}

async function restoreControls(player: RestoreCommands, snapshot: EpisodeSnapshot, active: () => boolean) {
  const { playback, tracks } = snapshot;
  const audio = tracks.find(track => track.type === 'audio' && track.selected);
  const subtitle = tracks.find(track => track.type === 'sub' && track.selected);
  if (active() && playback.time > 0) await player.seek(playback.time);
  if (active()) await player.setNumber('speed', playback.speed);
  if (active()) await player.setNumber('volume', playback.volume);
  if (active()) await player.setFlag('mute', playback.muted);
  if (active()) await player.selectTrack('aid', audio?.id ?? 'auto');
  if (active()) await player.selectTrack('sid', subtitle?.id ?? 'no');
  if (active()) await player.setFlag('pause', true);
}
