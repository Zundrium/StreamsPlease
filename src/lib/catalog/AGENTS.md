# Catalog

- Start in `client.ts` for the bound loaders passed to pages. `request-pool.ts` shares active requests, limits concurrency and caches series links by AniList ID.
- `coordinator.ts` selects providers, tracks cooldowns and reports fallback sources. Only official MyAnimeList requests receive a client ID. Use a generation in request keys when that setting changes.
- `providers.ts` validates request and response envelopes. `normalize.ts` checks the media fields for each response kind. `cache.ts` stores the archive index per provider and `result-cache.ts` stores provider results. Preview and native caches have separate keys.
- A `general` title comes from Cinemeta and has a `page` such as `imdb-tt0063350` or `imdb-tt0903747-s2`. `titlePage` in `normalize.ts` parses it. Its `id` is not an AniList ID. Use `mediaPage` and `mediaAnilistId` from `../torrent/providers.ts`.
- `matching.ts` maps AniList IDs to archive pages per provider. Keep the AniList ID when an archive match is missing or uncertain. `series.ts` validates and orders prequels and sequels.
- `search.svelte.ts`, `season.svelte.ts` and `series.svelte.ts` own page state. `detail-navigation.svelte.ts` tracks related shows and back history. `show-details.svelte.ts` ignores stale responses and can retain the previous discovery candidate.
- Shared visuals live in `components/`, screens in `../pages/` and tests in `tests/catalog/`.
