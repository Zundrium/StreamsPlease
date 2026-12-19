# Architecture

```text
SvelteKit UI + Lily components (Tauri WebView)
  ├─ catalog coordinator ──> native provider registry ──> AniList / MyAnimeList / Jikan / Kitsu
  │                              └─ persistent cross-provider identity resolver
  ├─ torrent providers ──> SubsPlease archive and Nyaa.si RSS and torrent metadata
  ├─ Tauri commands ──> librqbit session ──> trackers / DHT / peers
  ├─ player controls ─> in-process libmpv playback ──> episodes + trailers
  ├─ trailer search ───> bundled yt-dlp + Deno ──> first YouTube result
  ├─ room session ────> host gate / guest follower ──> reconciler ──> player controls
  │                        └─ Tauri commands + channel ──> iroh QUIC endpoint <──> other participants
  └─ media URL ───────> 127.0.0.1:<random>/torrents/:id/stream/:file
```

The stream server binds exclusively to `127.0.0.1`, selects a random available port on every launch, and exposes read-only routes only. Mutations are handled through protected Tauri commands.

The room endpoint is the one listener that other machines can reach. It exists only while a room is open, serves only the room protocol, and carries small control messages: room state, roster, status, and clock pings. Media never crosses it. The sync logic is framework-free TypeScript in `src/lib/room/`; the Rust side in `src-tauri/src/room/` transports and validates messages and tracks membership.

## Source organization

- `src/lib/components/app/`: app orchestration (wiring the player, torrent, and library modules to the UI), navigation, window controls, and updates.
- `src/lib/components/catalog/`: Search, Discovery, SubsPlease, show details, and shared catalog components.
- `src/lib/components/{library,player,settings,shared}/`: feature UI and reusable presentation.
- `src/lib/components/ui/`: locally owned Lily primitives.
- `src/lib/catalog/`: typed request client, validated storage, title matching, presentation helpers, and cancellable page state.
- `src/lib/discovery/`: recommendation and airing-candidate domain logic.
- `src/lib/library.ts` and `src/lib/library-import.ts`: persisted library normalization, identity-safe reducers, and backup hydration.
- `src/lib/torrent/`: ordered release providers, torrent sessions, file selection, track normalization and piece ranges.
- `src/lib/torrent/session.ts`: serialized torrent start/replace/release lifecycle.
- `src/lib/torrent/seeding.ts`: seeding overview normalization and display helpers.
- `src/lib/player/`: framework-free playback building blocks: `MpvClient` (the only place that talks to libmpv, with format-fixed property methods), `StreamLifecycle` (stream attempts, retries, and buffering watchdog), episode stream opening, seek coalescing, next-episode planning, keyboard shortcuts, and viewport math.
- `src/lib/room/`: watch-together sync: protocol types and guards, host-clock estimate, readiness, the reconciler, host and guest controllers, the backend transport, and the reactive `RoomSession`.
- `src/lib/components/room/`: room panel, roster, and status pill.
- `src/lib/backend/preview-room.ts`: simulated room for the browser preview.
- `src/lib/async/`: reusable generation tokens, serial queue, polling, and operation tracking primitives.
- `src/lib/library-store.svelte.ts`: reactive library state with injectable persistence.
- `src/lib/backend/commands.ts`: the typed Tauri command contract shared by `src/lib/backend.ts` (desktop invocation) and `src/lib/backend/preview.ts` (deterministic preview fixtures).
- `src-tauri/src/catalog/`: catalog adapter registry, AniList/MyAnimeList/Jikan/Kitsu adapters, persistent identity resolution, SubsPlease and Nyaa.si release clients.
- `src-tauri/src/catalog/http.rs`: shared provider HTTP layer with rate limiting, cooldowns, response caching, and bounded body reads.
- `src-tauri/src/torrent.rs` and `src-tauri/src/torrent/episode.rs`: persistent librqbit session, loopback stream server, torrent commands and episode selection.
- `src-tauri/src/seeding.rs`: seeding ledger, ratio policy, 10 GB cache eviction, and seeding commands.
- `src-tauri/src/room/`: iroh endpoint, invite codes, admission, framing, message validation, rate limits, and room commands.
- `src-tauri/src/runtime.rs`: bundled libmpv/trailer runtime discovery.
- `src-tauri/src/library_file.rs`: validated library backup import/export.
- `src-tauri/src/lib.rs`: plugin setup and command registration.
- `tests/`: Node regression tests for matching, caches, async state, preview identity, and library refresh.

## Torrent providers and episode selection

The ordered `torrentProviders` setting holds an enabled flag per source. Legacy settings
start with SubsPlease and then Nyaa.si. Search requests catalog data, the enabled archive
index and the enabled RSS query concurrently. Each result is checked against the series'
titles and aliases. A new search invalidates pending results from the previous search.

`src/lib/torrent/providers.ts` coordinates the source adapters in settings order. A series
lookup stops early if the first provider covers the known episode count. Otherwise the next
provider fills gaps. Equivalent numbers such as 1 and 01 keep their existing library labels.
SubsPlease individual releases take precedence over its explicit batch ranges. The Nyaa.si
adapter ranks candidates within each resolution using seed availability, episode specificity,
trusted status, remake status and seeder count. A source outage leaves the other results usable.

The native `nyaa_search` command queries the fixed HTTPS RSS endpoint in anime category
`1_2`. It validates the XML and v1 info hashes and extracts a numeric ID only from canonical
Nyaa.si download links. RSS requests are paced and cached for five minutes. A full RSS page
can trigger more specific searches for a batch, a season number or a complete release.
No Nyaa.si WebView permissions are required. The background Library refresh uses only known
SubsPlease pages and avoids replacing complementary episode lists.

On a series page, `nyaa_pack_episodes` can inspect up to three candidate packs to fill gaps.
The backend fetches a size-limited torrent file over HTTPS without redirects, checks the
info hash, piece count and file paths, and retains only approved Nyaa.si tracker addresses.
The command returns unique episode numbers. It never starts a download session for the videos.
The six most recent verified torrent files are kept in memory for playback.

The AniList ID remains the library identity. A series without an archive page uses
`anilist-<id>` as its local page key. The `catalog_media` command restores metadata by ID
when opening it from the library, a backup or a related series. Confirmed archive matches
can replace that page key while retaining progress.

When `add_magnet` receives an episode, it first checks for a cached torrent. Nyaa.si magnets
carry the canonical download link as an `xs` hint. Rust reconstructs the URL from the validated
ID and uses the verified torrent file. If the file is unavailable, the client can also retrieve
metadata through the trackers and DHT. It selects one video index. Ambiguous multi-file matches fail before
playback. Reopening the same hash updates the existing session's selected file. Piece
offsets use the complete file list, while the cache counts bytes already downloaded for
other episodes in the pack. The room protocol already carries the episode number.

## Catalog providers and outage behavior

The native `CatalogAdapter` registry declares provider IDs, labels, and supported capabilities.
`catalog_providers` exposes that ordered registry, and `catalog_request` accepts a provider plus a
search, season, or canonical-ID recommendation request, plus an optional MyAnimeList Client ID. Adapters return the same normalized `CatalogMedia` envelope; frontend
components do not parse provider responses. Existing AniList type aliases and IPC commands remain
compatible. Details enrichment still uses the existing AniList/SubsPlease path independently of
these listing capabilities.

`src/lib/catalog/coordinator.ts` handles capability routing, request deduplication, provider
cooldowns, and fallback. For each supported provider in priority order it uses fresh cached data,
then attempts a refresh, then uses validated stale results before trying the next provider.
Stale search results are retained for at most 30 days and seasons for 90 days. Provider caches
remain separate, timestamps are not reset by stale reads, and fallback caches do not prevent
recovery to the primary provider. A genuine empty response is not an outage. Provider failures,
missing identity mappings, and truncated listings are not silently reported as complete results.

AniList, Jikan, and Kitsu requests are paced and respect bounded cooldowns without automatic retries or
attempts to bypass access restrictions. Jikan lists are SFW, with up to 25 search results or four
season pages of 25 items. A season only includes matching year/season TV, TV_SHORT, and ONA items.
Kitsu returns up to 20 search results or four season pages of 20 items, excluding adult items
and validating the requested season/year and TV/ONA formats. Its season boundaries follow Kitsu's
December–February winter convention. If a later Kitsu page fails, validated earlier pages remain
available with an incomplete-coverage warning rather than losing the entire season.
Official MyAnimeList returns up to 50 search items or 100 seasonal items; recommendations use
verified reverse ID mappings and bounded detail requests. All official MAL requests are paced,
size-limited, and stop contacting the API during a cooldown after systemic errors. Artwork uses the explicitly allowed
`https://cdn.myanimelist.net` (Jikan) and `https://media.kitsu.app` (Kitsu) image origins;
no new WebView API/network permissions are needed.

AniList IDs remain canonical for the existing library. The separate native identity resolver
learns explicit AniList/MyAnimeList ID pairs and bootstraps independently from
[Fribb's reduced anime-offline database](https://github.com/Fribb/anime-lists), so an AniList outage
does not prevent mapping newly retrieved Jikan or Kitsu results. Validated mappings are stored in the
app cache's `catalog` directory, refreshed after seven days when needed, and usable stale when
Fribb is unavailable. Conflicting mappings in either direction are excluded. Unknown mappings
are omitted with a coverage warning, never inferred from title similarity or equal numeric IDs.
A first-ever fallback needs Fribb or previously learned mappings; no ID database is bundled.

To add another provider, implement and register a native `CatalogAdapter`, declare
its supported capabilities, normalize its data, extend the resolver's explicit source-ID import
where necessary, and add deterministic preview fixtures and tests. Add its settings option to
the normalized priority list; unlisted registry providers are appended automatically. Unsupported
capabilities are skipped without provider-specific coordinator or listing UI branches. The torrent provider order is independent of the catalog provider order.

Browser preview is isolated from desktop caches. Use `?catalogPreview=anilist-offline` to exercise
alternative-provider fallback or `?catalogPreview=offline` for all catalog providers unavailable.
Saved preview results still take precedence; use a fresh browser profile for an uncached fallback.
Remote artwork and trailer embeds still need network access. The preview uses simulated
episode playback. Search for **Fool Night** for a Nyaa.si-only pack or **Black Torch** for
overlapping releases. Use `?catalogPreview=nyaa-offline` to simulate an RSS outage.
Use `?catalogPreview=nyaa-retry` and play **Fool Night** to switch from an unavailable
release to another pack.
