---
name: streamsplease-playback
description: Change or investigate StreamsPlease native playback, torrent handoff, trailer restoration, track selection, viewport or room-driven controls.
---

# Follow a playback operation

Read `src/lib/player/mpv/AGENTS.md` first. Trace the UI event through `src/lib/app/playback/` to one operation in `src/lib/player/`. Identify the owner of the media, timers and pending work.

- Keep the existing in-process renderer. Use only format-checked `MpvCommands` methods. Check active wrapper declarations and native implementation before changing a property. Observe node data. Never request a node getter.
- For a track change pass a string through the wrapper, update optimistically and reconcile from the next observation. For a seek or load recheck the active session after awaiting work. Test replacing or disposing the session while work is pending.
- A native access violation requires isolating the last FFI call. Remove unsafe reads and reproduce the smallest affected flow. Do not retry a crash.
- Keep room requests on the existing player port. Guests request actions, the host decides. Check pause when the host leaves the player and ensure a linked host device retains guest controls.
- Run the relevant `tests/player/` or `tests/room/` tests. Verify in Windows Tauri with `npm run test:desktop` and add `-- --room` or `-- --trailer` when relevant. Also verify the actual changed action in `npm run tauri dev`.

A local two-window run cannot establish firewall behavior or drift across networks. Report precisely which machines and actions were tested.
