# App composition

- `StreamsPleaseApp.svelte` renders the shell, wires page props and mounts `window-events.ts`. Keep page markup in `../pages/`.
- `session.svelte.ts` constructs the services once. `navigate` closes a trailer before changing views. `preferences.svelte.ts` applies settings. `presence.svelte.ts` connects linked devices.
- `episodes/session.svelte.ts` owns the episode request, next episode and return view. `episodes/progress.svelte.ts` writes progress and offers ratings. Keep persistence rules in `../library/`.
- `playback/` connects the player to the shell. Keep algorithmic changes in `../player/` and asynchronous guards in `../async/`. Dispose subscriptions, scheduled work and listeners when their owner goes away.
- `remote/` handles the D-pad, OK and Back on a TV. `remote-control.ts` routes keys, `focus.ts` picks the next control and `editing.ts` handles text fields and sliders. Mark exceptions with the existing `data-remote-*` attributes.
