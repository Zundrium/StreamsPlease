# Profile sync and linked devices

- `connect.svelte.ts` connects the stores and lifecycle effects. `session.svelte.ts` serializes exchanges and pairing. Save pending edits in `journal.ts` before reading the other copy. A stale revision requires another read.
- `profile.ts` captures and restores local data. `profile-format.ts` checks the document and its size. `profile-merge.ts` resolves identity, deletions and per-episode changes. AniList IDs are canonical.
- Only a linked-device profile can include friends. The native backend in `src-tauri/src/profile_sync.rs` routes reads and writes to the selected file or device.
- `handoff.svelte.ts` handles playback reports, pausing and room passes. `device-join.svelte.ts` decides when to join. Ignore replies for an expired request and keep explicit departures from triggering an immediate rejoin.
- A linked device can also redeem a code. The device that showed it then adopts the group's profile ID in `linked()`, and its own data merges with lower precedence. `pairingFailed` ends an offer that was used without a link.
- `components/DeviceLink.svelte` calls `discover()` while My devices is open and visible, and `stopPairing()` otherwise. `session.svelte.ts` then offers and searches at once, renews the ticket after four minutes and starts again after a link, refusal or cancel. Offers have their own queue and `redeem()` waits outside the sync queue, so profile sync continues. Pairing results go to `nearby.message`, sync failures to `error`.
- `provider-prompt.svelte.ts` asks a newly linked device for its provider configuration when this device has none. `session.svelte.ts` reports each new link once through `onLinked`. `src/lib/app/session.svelte.ts` holds the question back during pairing and playback. Copying needs a choice in that dialog or in Settings. The link or document never enters a profile.
- `tests/sync/` simulates profile revisions, linked machines, clock offsets and delayed room events.
