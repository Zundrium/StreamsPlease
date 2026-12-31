# Torrent discovery and playback

- `providers.ts` creates the callbacks used by the catalog, library, and player. Keep them usable when passed individually. `show-lookup.ts` owns the details, provider order, and warnings for one lookup. Recheck enabled providers before each request.
- A lookup only asks providers with the category of its page. `ProviderCatalog.category` decides it.
- `episode-merge.ts` validates magnets, applies provider priority, and preserves existing episode labels. `archives.ts` merges indexes and schedules and `archive.ts` expands archive batches. `release-search.ts` coordinates search and fallback queries.
- `provider-config.svelte.ts` holds the native configuration and `page-owner.ts` maps a page to its archive.
- Follow a search result through `releases/validation.ts` for validation, `titles.ts` for parsing, `candidates.ts` for matching and ranking, `packs.ts` for bounded file checks, and `episodes.ts` for downloads and alternatives.
- `session.ts` serializes starts and stops. A superseded start must release its own torrent. `media.ts` keeps original file indices for stream URLs and buffering. `seeding.ts` normalizes cache and transfer statistics.

Run the Windows Node tests in `tests/torrent/` and `tests/backend/` from the repository root. Native input validation and file selection live in `src-tauri/src/torrent/`.
