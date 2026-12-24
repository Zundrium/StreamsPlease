# Architecture

```text
SvelteKit UI + Lily components (Tauri WebView)
  ├─ catalog coordinator ──> native provider registry ──> AniList / MyAnimeList / Jikan / Kitsu
  │                              └─ persistent cross-provider identity resolver
  ├─ torrent providers ──> SubsPlease archive and Nyaa.si RSS and torrent metadata
  ├─ Tauri commands ──> librqbit session ──> trackers / DHT / peers
  ├─ player controls ─> in-process libmpv playback ──> episodes on Windows and Android
  ├─ trailers ────────> Windows libmpv + yt-dlp + Deno / Android provider embed or link
  ├─ profile sync ────> local journal ──> optional synced document
  │                        ├─ linked devices ──> iroh QUIC endpoint <──> your other devices
  │                        └─ native file grant ──> cloud folder
  ├─ room session ────> host gate / guest follower ──> reconciler ──> player controls
  │                        └─ Tauri commands + channel ──> iroh QUIC endpoint <──> other participants
  └─ media URL ───────> 127.0.0.1:<random>/torrents/:id/stream/:file
```

The stream server binds exclusively to `127.0.0.1`, selects a random available port on every launch, and exposes read-only routes only. Mutations are handled through protected Tauri commands.

Two listeners can be reached from another machine. The room endpoint serves the room ALPN and carries control messages. The device endpoint serves linked devices and carries the profile document, what a device is playing and pause requests. Each participant gets the video independently through librqbit. Playback stays in the existing in-process libmpv renderer.

## Android

The Android target shares the SvelteKit bundle, Rust catalog, torrent engine, room protocol and player state with Windows. `tauri.android.conf.json` excludes desktop runtimes and updater artifacts. The Android-only plugin in `src-tauri/mobile` supplies file pickers, system insets, Back handling, audio focus and an in-process libmpv surface behind the WebView.

`MpvClient` sends Android controls through the typed `androidPlayer` adapter. Rust validates each action, including the active loopback port and torrent path for media loads. Kotlin observes property changes and publishes typed events to the main WebView channel. Track and chapter notifications trigger bounded reads of scalar fields. Neither platform uses a direct node getter. A destroyed player cannot send late position events to its replacement.

When a paused player resizes, the Android plugin sends the new dimensions to mpv. Once the [surface texture timestamp](https://developer.android.com/reference/android/graphics/SurfaceTexture#getTimestamp()) changes, the plugin clears the size override so [mpv reads the native window dimensions](https://github.com/mpv-player/mpv/blob/v0.41.0/video/out/android_common.c#L84-L104) and redraws the same frame. This keeps rotation and full-screen changes independent of playback and room seeks.

The plugin pads the window for system bars, cutouts and the keyboard, then zeroes those insets so the WebView does not add them again. Page styles must not add safe-area padding of their own. Full screen removes the native padding and locks the activity to landscape. Only the player controls then use the safe-area variables. The video surface follows every WebView size change, because its margins are ratios that can stay the same through a rotation.

## Optional profile sync

`ProfileSync` in `src/lib/sync` serializes file operations. A local change schedules a sync after 1.2 seconds. A visible app also polls once a minute and syncs on focus, connectivity and visibility changes. Each linked profile has a local IndexedDB journal. Edits are recorded before a remote read so they can be merged on a later attempt. Unlinked profiles do no cloud work.

The versioned document includes a random profile identifier and timestamped changes for series, episodes, scores and individual preferences. Device-generated writer identifiers break time ties. Episode history tracks explicit unwatch operations. Deletions retain markers so an older copy cannot restore cleared scores. AniList IDs are canonical. Ambiguous provider identities fail validation. The app rejects mismatched IDs, malformed files and data above 8 MB.

The backend stores the chosen path or Android document URI in app-private configuration. The WebView gets the file name and profile ID. Windows opens the selected JSON file exclusively during revision checks and writes. Android requests a persistent read/write grant through the [Storage Access Framework](https://developer.android.com/guide/topics/providers/document-provider) and releases it on disconnect. A stale revision triggers another read and merge. These checks cover changes visible to the device. Remote propagation, independent offline copies and conflict files remain under the cloud provider’s control.

### Linked devices

`src-tauri/src/devices` keeps a copy of the profile document on each device. The frontend merges into its own copy first. It then reads, merges and writes the copy on every linked device with the same revision check that file sync uses. A device that receives a write tells its frontend, which merges the change and passes it on. Identical copies are never sent again.

The endpoint has its own key and the `streamsplease/devices/2` ALPN. It opens while a QR code is shown or a device is linked. A `spdevice1:` code contains the device ID and a random ticket that works once and expires after five minutes. An unknown device can only redeem that ticket, and a few slots limit how many can try at once. The key and the list of linked devices live in `devices-v1.bin`, protected for the current Windows user. Devices dial each other through every default iroh relay, so no address is stored.

Changes reach linked devices at most every 15 seconds during use. A device that did not answer is tried again once a minute, on focus and on **Sync now**.

`DeviceHandoff` reports the loaded episode to each linked device when it starts, pauses, seeks, changes or stops, and every 15 seconds while it plays. The reply carries what the other device plays, so a device that starts later knows at once. Receivers advance the position themselves, and treat a playing device as stopped after 45 seconds of silence. Messages to one device are sent one at a time and skip to the latest state. **Continue here** opens the reported release at that position and asks the other device to pause. Both sides validate the release with the room media rules.

## Friends and rooms

- Loading the local profile opens no endpoint. With accepted friends, the app hosts a room by default after startup. **Go online at startup** can disable this. Without contacts, the app stays offline until the user hosts, joins, or chooses **Go online** to exchange friend codes. Accepting a first friend from that session opens a watch room.
- Joining another room replaces the current endpoint. An automatic host resumes hosting after leaving a guest session or a failed join. Going offline, ending the room, removing the last friend from an automatic room, or closing the app shuts the endpoint down.
- Rust stores the device’s persistent iroh key and up to 128 accepted contacts in `friends-v1.bin` under the app’s local data directory, protected for the current Windows user. The WebView receives the public ID and contacts. Existing room display names carry over. New profiles use a generated name.
- A `spfriend1:` code contains the public device ID and an allowlisted iroh relay address. A `sproom2:` code adds a random room ticket. Room protocol v4 lets a guest ask the host to play, pause or change the queue. It also distinguishes the guest handshake from friend requests, status checks, and invitations. The endpoint verifies the sending device against its authenticated iroh connection. Neither code contains an IP address.
- A confirmed friend’s status request can retrieve a device-bound ticket through the `rejoin` field. The host checks membership, lock, capacity, and guest removal before issuing it. The client refreshes this ticket before switching rooms. Removing a friend revokes their ticket. Removing a guest also blocks new tickets for that room until they accept another invitation. An independently shared room code remains valid for the life of the room, subject to the room lock and participant limit.
- While Friends or the poster picker is open, the app checks availability directly with saved friends. Only confirmed friends can request activity. The opt-in payload contains a title and episode. Incoming prompts have bounded concurrency, rate limits and a 90-second timeout. There is no presence service or offline queue.
- Shared bookmarks live in validated, per-profile local storage. A bookmark keys the series by AniList ID with a provider slug fallback, and the group by its sorted set of friend IDs. The library stores the usual show entry and personal progress. Library exports omit social data.
- An empty automatic room leaves solo playback alone. When a friend joins, the host adopts the loaded episode, position, speed and play state regardless of the activity preview setting. When the last guest leaves, the host releases the local player without stopping it. A dropped connection gets a grace period for reconnection.
- The host keeps the queue in `src/lib/room/queue.ts` and broadcasts it without magnets. Rust caches it for guests who join later. A guest sends the release to the host, and may remove only its own items. When the current file ends, the host loads the first item through the normal room load.
- A poster invitation takes priority over an existing solo episode. The host waits for acceptance and the matching roster entry before starting the chosen episode. A room change, newer media selection or replacement playback invalidates a pending start. Room synchronization uses the host controller, readiness gate and player reconciler.

## Source organization

- `src/lib/components/app/`: app orchestration (wiring the player, torrent, and library modules to the UI), navigation, window controls, and updates.
- `src/lib/components/catalog/`: Search, Discovery, season browsing, the SubsPlease archive, show details, and shared catalog components.
- `src/lib/components/{library,player,settings,shared}/`: feature UI and reusable presentation.
- `src/lib/components/ui/`: locally owned Lily primitives.
- `src/lib/catalog/`: typed request client, validated storage, title matching, presentation helpers, and cancellable page state.
- `src/lib/discovery/`: recommendation and airing-candidate domain logic.
- `src/lib/library.ts` and `src/lib/library-import.ts`: persisted library normalization, identity-safe reducers, and backup hydration.
- `src/lib/ratings/` holds personal score validation, profile persistence, completion rules, recommendation filtering and MyAnimeList file parsing.
- `src/lib/torrent/`: ordered release providers, torrent sessions, file selection, track normalization and piece ranges.
- `src/lib/torrent/session.ts`: serialized torrent start/replace/release lifecycle.
- `src/lib/torrent/seeding.ts`: seeding overview normalization and display helpers.
- `src/lib/player/`: framework-free playback building blocks: `MpvClient` (the only place that talks to libmpv, with format-fixed property methods), `StreamLifecycle` (stream attempts, retries, and buffering watchdog), episode stream opening, seek coalescing, next-episode planning, keyboard shortcuts, and viewport math.
- `src/lib/room/`: watch-together sync: protocol types and guards, host-clock estimate, readiness, the reconciler, host and guest controllers, the backend transport, and the reactive `RoomSession`.
- `src/lib/social/` contains the friend and activity guards, local bookmarks, social session and invitation coordination.
- `src/lib/components/room/` and `src/lib/components/social/` contain the room panel, player overlay, friends list, poster menu, badges, picker, and popups.
- `src/lib/backend/preview-room.ts` and `src/lib/backend/preview-social.ts` simulate the room and friends in browser preview. Alice has a joinable room by default. Use `?social=request`, `?social=invite` or `?social=sync` for incoming prompts, `?social=visitors` for guests joining your room, and `?social=empty`, `?social=decline`, `?social=locked` or `?social=offline` for other states.
- `src/lib/async/`: reusable generation tokens, serial queue, polling, and operation tracking primitives.
- `src/lib/library-store.svelte.ts`: reactive library state with injectable persistence.
- `src/lib/backend/commands.ts`: the typed Tauri command contract shared by `src/lib/backend.ts` (desktop invocation) and `src/lib/backend/preview.ts` (deterministic preview fixtures).
- `src-tauri/src/catalog/`: catalog adapter registry, AniList/MyAnimeList/Jikan/Kitsu adapters, persistent identity resolution, SubsPlease and Nyaa.si release clients.
- `src-tauri/src/catalog/http.rs`: shared provider HTTP layer with rate limiting, cooldowns, response caching, and bounded body reads.
- `src-tauri/src/torrent.rs` and `src-tauri/src/torrent/episode.rs`: persistent librqbit session, loopback stream server, torrent commands and episode selection.
- `src-tauri/src/seeding.rs`: seeding ledger, ratio policy, 10 GB cache eviction, and seeding commands.
- `src-tauri/src/room/` implements the iroh endpoint, protected device identity, friend and room commands, admission, framing, validation and rate limits.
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
No Nyaa.si WebView permissions are required. The background Library refresh checks known
SubsPlease pages for episodes and preserves complementary episode lists. It also checks the
current season catalog for airing status and finale dates, including the previous season
during the first week of a new season. Matching happens locally by AniList ID.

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

## Episode timeline

`MpvClient` observes mpv's [chapter list](https://mpv.io/manual/stable/#command-interface-chapter-list) as a node alongside the track list. The app consumes property events only. `src/lib/player/episode-segments.ts` validates chapter order and derives intervals from named chapters and the following boundary. Only a final ending can extend to the end of the file. Episode changes clear the chapters, and trailers have no episode markers.

AniSkip lookups are enabled by default and can be disabled per device. When a chapter is missing, `episode_segments` resolves a numeric episode's AniList ID to a MyAnimeList ID through the native AniList metadata cache. The [AniSkip adapter](https://api.aniskip.com/docs) requests opening and ending intervals over HTTPS. It prefers the closest reported runtime within ten seconds, rejects overlapping intervals and caches results in memory for an hour. Each player ignores stale responses and preserves local chapters when the sources disagree. Timings stay local to each viewer. Selecting **Skip intro** sends the opening's end time through the existing seek handler. A host's skip follows the same room synchronization path as a timeline seek.

The timeline and prompts share one set of markers per playback session. The next episode becomes available at the start of the ending. The 80-second fallback waits for an outstanding lookup. Prompts follow the reported playback position, so previewing a seek has no effect.

In the browser preview, play episode 01 of **Black Torch** for an opening at zero and an ending followed by an epilogue. Episode 02 uses the AniSkip fixture.

## Personal ratings

The WebView stores a validated score list and prompt preference in `streamsplease.ratings.v1.<profile ID>`. Ratings use AniList IDs, with explicit MyAnimeList mappings and a provider slug fallback. The score index rejects conflicting numeric identities. Library JSON backups and room messages omit scores.

Only progress changes can report a new library completion. Playback records that event at the normal watched threshold. It defers the prompt until the ending finishes, the file ends or the episode is stopped or replaced. Without an ending marker, leaving the player also triggers the prompt. The current episode's metadata from next-episode planning also identifies a finale for room viewers without a complete library history. No extra mpv properties or room messages are used. Recommendations reuse the catalog coordinator with the completed series ID after the score has been saved.

The file picker exposes the selected XML or gzip file to the WebView. The importer bounds the compressed and decoded input, rejects document type and entity declarations, and reads only the fields needed for ratings and list progress. The `rating_mappings` command uses the catalog identity resolver in batches of up to 200 IDs. The native `export_mal_ratings` command validates the rows, escapes XML and saves through the same platform-specific picker as library backups.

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
