# Library

- `store.svelte.ts` connects reactive state to persistence. In `identity.ts`, use `matchLibraryShow` for loaded details or `matchLibrarySeries` for an ID and slug. Prefer an exact AniList ID. A reused slug with conflicting known IDs cannot read or change the saved series.
- `membership.ts` handles following and Discovery choices. `metadata.ts` refreshes catalog data. `watched.ts` updates watched episodes. `selectors.ts` groups and sorts the library.
- `resume.ts` owns the minimum saved position and watched threshold. `../app/episodes/progress.svelte.ts` controls save frequency. Test with `tests/library/resume.test.ts`.
- `profiles.svelte.ts` implements `ProfileChoices`. `LibraryStore.entries` is always the active library and the others wait in `LibraryProfiles`. The main profile keeps the original storage key and takes its name from the display name. Which profile is active stays on this device. Switch only through `select`, so `onSwitch` saves progress and stops playback before the library changes.
- After an `await`, check that `LibraryStore.profile` is unchanged before writing personal data.
- `local-storage.ts` distinguishes missing, cleared and corrupt data. `validation.ts` normalizes old entries. `merge.ts` reconciles duplicates.
- `backup.ts` parses exports, `hydrate-backup.ts` restores provider data and `file-transfer.ts` handles file selection. Keep the saved format backward compatible.

Use `tests/library/fixtures.ts` and `tests/support/memory-storage.ts`. For cross-device merging see `../sync/`.
