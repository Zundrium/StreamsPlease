# Discovery

- `../pages/discovery/` owns the screen. `airing.ts` builds candidates and their timing. Airing candidates exclude series with prequels and titles that clearly indicate a sequel.
- `recommendations.svelte.ts` captures the current seeds on entry and refresh. Leaving or refreshing invalidates pending responses.
- `recommendations.ts` selects up to ten distinct AniList IDs from recently loved entries. When an archive is enabled, recommendations need a confirmed archive match. Otherwise, `DiscoveryPage.svelte` uses catalog titles directly. Exclude reviewed shows by AniList ID or slug and retain the provider’s releases when merging details.
- `tests/discovery/` covers filtering, metadata and cancellation. The shared request client and provider matching live in `../catalog/`.
