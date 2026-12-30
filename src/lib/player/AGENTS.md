# Player

- `controls/` owns keyboard shortcuts, auto-hide, seek scheduling and viewport math. For control markup use `../pages/player/`.
- `episodes/` owns playback requests, next episode planning and chapter/skip markers.
- `streaming/` owns buffering and attempt generations in `lifecycle.ts`, loading in `open-episode.ts` and post-trailer restoration in `restore-episode.ts`. Ignore late work after an episode changes.
- `mpv/` owns the native command contract. Read [mpv safety](mpv/AGENTS.md) before changing native playback. `android/` adapts the same contract to mobile actions and events.
- `trailers/` owns supported links, requests, media events and the controller. `../app/playback/` binds these modules to the UI.

Keep pure logic independent of Svelte and Tauri runtime imports. Run `tests/player/` and verify the affected flow on Windows.
