# Settings pages

`AccountSettingsPage.svelte` supplies the panels to `SettingsLayout.svelte`. Find navigation labels in `sections.ts` and persisted preference defaults and validation in `src/lib/settings/preferences.ts`.

- `transfer.svelte.ts` tracks a pending file operation and its result. Cancellation clears feedback. The library uses `src/lib/library/file-transfer.ts` for JSON files.
- `ProviderConfiguration.svelte` adds a configuration by URL or file. A cancelled picker changes nothing. On a TV it asks native code whether a picker exists before it shows **Choose file**.
- `RatingsSettings.svelte` checks the active profile before applying imports and starting exports. `ratings-transfer.ts` looks up missing IDs and formats the result.
- `SeedingSettingsPanel.svelte` polls while active. Validate cache and speed data through `src/lib/torrent/seeding.ts`.
- `UpdateSettings.svelte` starts manual checks. `src/lib/updates/session.svelte.ts` connects the UI to `controller.ts`, which shares pending requests and waits for acceptance before installation.

Exercise transfers and preference migration in `tests/settings/`, update consent and progress in `tests/updates/`.
