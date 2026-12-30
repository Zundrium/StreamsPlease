# Personal ratings

- `model.ts` validates scores and indexes saved ratings by AniList ID, MyAnimeList ID, and slug. Conflicting IDs must never overwrite a local score.
- `store.svelte.ts` keeps scores and prompt settings separate for each profile. Preserve unreadable saved data. `completion.ts` verifies the series and playback position before prompting. `components/RatingDialog.svelte` owns recommendation requests and their cancellation.
- `myanimelist.ts` reads XML or gzip locally. Keep both size limits, the XML declaration checks, and bounded ID lookups. `list-transfer.ts` merges scores and prepares export rows while preserving local progress. Unlinked scores can keep their MyAnimeList ID for a later retry.

Tests for these behaviors live in `tests/ratings/`. The settings page and its tests cover file operation state and profile changes.
