# Playback integration

Read [mpv safety](../../player/mpv/AGENTS.md). Verify with `npm run test:desktop` and the affected Windows flow.

- `episode-engine.svelte.ts` connects torrent sessions, stream attempts and native events. Route events only to the current media owner.
- `trailer-session.svelte.ts` borrows the same player, hides it during transitions and restores the original paused episode. `../../player/streaming/restore-episode.ts` checks for replacement at each async boundary.
- `video-layout.svelte.ts` measures the viewport and owns margins, fullscreen and delayed resizes. `player-controls.svelte.ts` binds player actions. Use `../../player/controls/` for pure behavior.
- `room-playback.svelte.ts` adapts the room to existing player commands. The host leaving the player or minimizing pauses the room, even with another host device present.
