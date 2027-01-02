# Architecture

```text
SvelteKit UI + Lily components (Tauri WebView)
  ├─ catalog coordinator ──> native provider registry ──> AniList / MyAnimeList / Jikan / Kitsu / Cinemeta
  │                              └─ persistent cross-provider identity resolver
  ├─ torrent providers ──> native provider engine ──> hosts in the user's configuration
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

The room endpoint serves the room ALPN and carries control messages. The device endpoint serves linked devices and carries the profile document, what a device is playing, pause requests, and requests to join a room with their answers. Each participant gets the video independently through librqbit. Playback stays in the existing in-process libmpv renderer.

## Nearby pairing

While **My devices** is open and the app is visible, the device offers a link and searches at the same time. The offer creates a temporary iroh endpoint with relays disabled. Windows uses `mdns-sd` and Android uses `NsdManager` to publish a `_sp-pair-v1._udp` service. Its instance name combines the platform and the temporary endpoint’s public ID. The app derives a short display label from those values. A TV uses the phone prefix, which 1.1.0 and older accept, and adds a `platform=tv` TXT attribute so newer versions list it as a TV. A `tag` TXT attribute hashes the permanent device ID with the instance name. Only a device that already knows that ID can recognize it, so the list leaves out this device and linked ones. Version 1.1.0 sends no tag and is always listed. The advertisement contains no profile ID, permanent device ID, room pass or QR ticket.

The search looks for these service instances. Rust keeps up to 32 results, filters for private IPv4 addresses and selects only a peer in the current search. The WebView gets labels and IDs. Each search or offer lasts up to five minutes. The app renews the ticket after four minutes and keeps the advertisement and the search running. Closing the screen, hiding the app or starting a link withdraws the offer and ends the search. Android uses a distinct handle for each registration so delayed cleanup cannot stop a later one.

Pairing uses the `streamsplease/nearby/profile/1` iroh protocol. Both peers derive the same six digits locally using the connection’s TLS exporter with the negotiated protocol as context. Each screen gets its own single-use request ID. The devices exchange approval over that connection and wait up to one minute for both answers. Declining, leaving or losing the connection cancels the comparison.

After both approvals, the offering device delivers its existing single-use device code and listening port over the encrypted stream. The receiving device combines the port with the observed local address and runs the normal device link.

## Android

The Android target shares the SvelteKit bundle, Rust catalog, torrent engine, room protocol and player state with Windows. `tauri.android.conf.json` excludes desktop runtimes and updater artifacts. The Android-only plugin in `src-tauri/mobile` supplies file pickers, system insets, Back handling, audio focus and an in-process libmpv surface behind the WebView.

### Google TV

One APK serves phones, tablets and TVs. The manifest adds a Leanback launcher entry and banner, and marks Leanback, touch and camera hardware as optional. At startup `detectTelevision` asks the plugin whether Android reports a TV. `isTelevision()` then adapts the interface and sets `data-television` on the page for the TV styles in `src/app.css`.

On a TV, `RemoteControl` in `src/lib/app/remote` moves focus by the position of controls on screen and handles OK, Back and media keys. `mountWindow` creates it. Android turns the D-pad center key into Enter and forwards media keys and Back through the mobile event channel.

### Mobile playback

`MpvClient` sends Android controls through the typed `androidPlayer` adapter. Rust validates each action, including the active loopback port and torrent path for media loads. Kotlin observes property changes and publishes typed events to the main WebView channel. Track and chapter notifications trigger bounded reads of scalar fields. Neither platform uses a direct node getter. A destroyed player cannot send late position events to its replacement.

Phones and tablets draw video in a TextureView. A TV uses a SurfaceView below the WebView, so Android can show the video on its own layer, and decodes without copying each frame when the hardware allows it. mpv falls back to copied frames and then to software decoding.

When a paused player resizes, the Android plugin sends the new dimensions to mpv. Once the [surface texture timestamp](https://developer.android.com/reference/android/graphics/SurfaceTexture#getTimestamp()) changes, the plugin clears the size override so [mpv reads the native window dimensions](https://github.com/mpv-player/mpv/blob/v0.41.0/video/out/android_common.c#L84-L104) and redraws the same frame. A SurfaceView has no such timestamp, so a TV clears the override after a short delay. This keeps rotation and full-screen changes independent of playback and room seeks.

The [Android updater](../src-tauri/src/updates/android.rs) finds the newest release with an APK for the running architecture. Its [download code](../src-tauri/src/updates/android/download.rs) writes the APK to the app cache and checks the byte count. [UpdateInstaller.kt](../src-tauri/mobile/android/src/main/java/app/streamsplease/bridge/UpdateInstaller.kt) verifies the SHA-256 digest from GitHub and opens the system installer when the app is in the foreground. On a TV it first opens the system setting for unknown apps when that permission is missing. Android requires the same signing key for updates.

The plugin pads the window for system bars, cutouts and the keyboard, then zeroes those insets so the WebView does not add them again. Page styles must not add safe-area padding of their own. Full screen removes the native padding and locks the activity to landscape. Only the player controls then use the safe-area variables. The video surface follows every WebView size change, because its margins are ratios that can stay the same through a rotation.

## Optional profile sync

`ProfileSync` in `src/lib/sync` serializes file operations. A local change schedules a sync after 1.2 seconds. A visible app also polls once a minute and syncs on focus, connectivity and visibility changes. Each linked profile has a local IndexedDB journal. Edits are recorded before a remote read so they can be merged on a later attempt. Unlinked profiles do no cloud work.

The versioned document includes a random profile identifier and timestamped changes for series, episodes, scores and individual preferences. Device-generated writer identifiers break time ties. Episode history tracks explicit unwatch operations. Deletions retain markers so an older copy cannot restore cleared scores. AniList IDs are canonical. Ambiguous provider identities fail validation. The app rejects mismatched IDs, malformed files and data above 8 MB.

The backend stores the chosen path or Android document URI in app-private configuration. The WebView gets the file name and profile ID. Windows opens the selected JSON file exclusively during revision checks and writes. Android requests a persistent read/write grant through the [Storage Access Framework](https://developer.android.com/guide/topics/providers/document-provider) and releases it on disconnect. A stale revision triggers another read and merge. These checks cover changes visible to the device. Remote propagation, independent offline copies and conflict files remain under the cloud provider’s control.

### Linked devices

`src-tauri/src/devices` keeps a copy of the profile document on each device. The frontend merges into its own copy first. It then reads, merges and writes the copy on every linked device with the same revision check that file sync uses. A device that receives a write tells its frontend, which merges the change and passes it on. Identical copies are never sent again.

Before the profile, two devices exchange their device lists over `streamsplease/devices/9`. Each entry has the time of its last change, and the newest change wins. Removed devices stay in the list as removed, so an outdated list cannot bring them back. Older versions keep their own list.

The endpoint has its own key and the `streamsplease/devices/4` ALPN. It also negotiates version 3 with older clients and omits the optional room name from their requests and replies. It opens while a code is shown or a device is linked. A `spdevice1:` code contains the device ID and a random ticket that works once and expires after five minutes. An unknown device can only redeem that ticket, and a few slots limit how many can try at once. The key and the list of linked devices live in `devices-v1.bin`, protected for the current Windows user. Devices use local addresses observed on authenticated connections alongside the default iroh relays. Addresses stay in memory and are cleared on unlink or restart.

The document has an optional `friends` list for linked devices. A document in a profile file leaves it out, and older versions ignore it. Only adding or removing a friend counts as a change, because each device learns names and relays itself. A friend’s app admits device keys it has accepted, so `SocialSession` keeps a synced friend in `waiting` until they accept this device. While online, the app sends each waiting friend a request and retries unreachable ones every minute. It stops after a decline or an unanswered prompt. A device reports its friends only after it applied the list once, so a missing local list never deletes friends elsewhere.

An optional `profiles` field holds the other library profiles with a separate library each. The top-level `library` belongs to the main profile. Version 1.4.2 ignores the field, and newer devices add it again after such a device rewrites the document. A removed profile stays removed. The active profile is stored per device and never enters the document.

Changes reach linked devices at most every 15 seconds during use. A device that did not answer is tried again once a minute, on focus and on **Sync now**.

**My devices** uses the existing playback exchange to check availability independently from profile sync. A valid reply, including an idle reply, marks the device online. A failed check clears the indicator, and a report older than 75 seconds needs a fresh check. The panel refreshes every 15 seconds while visible. Removing a link clears its status. Dismissing a playback offer leaves the device visible in the list. Android waits for **My devices** to close before automatically following another device into a room.

`DeviceHandoff` reports the loaded episode to each linked device when it starts, pauses, seeks, changes or stops, and every 15 seconds while it plays. The reply carries what the other device plays, so a device that starts later knows at once. Receivers advance the position themselves, and treat a playing device as stopped after 45 seconds of silence. Messages to one device are sent one at a time and skip to the latest state. **Continue here** opens the reported release at that position and asks the other device to pause. **Open paused** loads an unshared paused video without an autoplay request. Both sides validate the release with the room media rules.

Each room starts with a display name made from the host's name and a random six-character suffix. The welcome message carries it in `hostName`. It is independent of the invite ticket and private device passes. The host still appears under its regular display name in the roster.

A linked device reports `roomName` whenever it has a room and a loaded video. The separate `room` flag marks an active shared session for automatic joining. A solitary automatic host also accepts manual joins. **Join here too** asks the other device for its room pass and follows the room state, including paused playback. Linking the devices grants that permission. The request carries the library profile of the asking device. The same profile gets the room pass and shares the seat. Another profile gets its own ticket from `room_pass` with a `guest` profile and becomes a separate person, and it never joins automatically or takes over solo playback. A guest that answers fetches this ticket from the host over the `streamsplease/room-linked/1` ALPN. An answer only applies to the pending device request and expires after 30 seconds.

`DeviceJoin` decides when to ask. On Android it asks by itself while the app is visible, solo or in an empty automatic room, and plays or opens no video or trailer. A paused video does not count, and the room load saves its progress first. A report or pass that arrives while the own room is connecting is used once that settles. A manual leave, a removal or a dismissal blocks that device. The block lifts when it reports playback outside a room, or two minutes after it reports nothing without a room report in between. Silence alone never lifts it. Cancelling a join while it connects counts as a manual leave. An automatic join is abandoned when the player becomes busy before the room is entered. After a lost connection or a request without a pass, it waits 30 seconds before asking that device again. A failed join also waits 30 seconds, and the wait doubles up to ten minutes with each further failure, until a join succeeds, the user joins by hand or that device reports being outside a room. A device sends its answer to a request up to three times while it stays in that room. `HostController` keeps a new second device from holding the room until it has stayed ready for ten seconds, as long as the person's first device is watching. The host's own player counts as the first device of person 0. The room pauses when the host leaves the player, is minimized, fails or buffers. `WatchTogether` counts the host and its second device as present in synced series when either is a saved friend of the other.

## Friends and rooms

- Loading the local profile opens no endpoint. With accepted friends, the app hosts a room by default after startup. Without contacts, it opens that room when the user opens the player. **Open a room automatically** can disable both. The app does not reopen a room the user ended or one that failed to open. Accepting a first friend from that session opens a watch room.
- Joining another room replaces the current endpoint. An automatic host resumes hosting after leaving a guest session or a failed join. Going offline, ending the room, removing the last friend from an automatic room, or closing the app shuts the endpoint down.
- Rust stores the device’s persistent iroh key and up to 128 accepted contacts in `friends-v1.bin` under the app’s local data directory, protected for the current Windows user. The WebView receives the public ID and contacts. Existing room display names carry over. New profiles use a generated name.
- A `spfriend1:` code contains the public device ID and an allowlisted iroh relay address. A `sproom2:` code adds a random room ticket. Room protocol v8 lets a guest ask the host to play, pause or change the queue, and answer the ready check. It also distinguishes the guest handshake from friend requests, status checks, and invitations. The endpoint verifies the sending device against its authenticated iroh connection. Neither code contains an IP address. The welcome also gives each guest a private pass, and the host has one for person 0. It can be shared with a linked device. The host seats up to three connections as one person, even in a locked or full room. The host's extra device does not count as a participant. A pass stops working when that person is removed or has left, and the host's pass ends with the room. The host itself cannot be removed. Removal also blocks devices of that person that left earlier.
- A confirmed friend’s status request can retrieve a device-bound ticket through the `rejoin` field. The host checks membership, lock, capacity, and guest removal before issuing it. The client refreshes this ticket before switching rooms. Removing a friend revokes their ticket. Removing a guest also blocks new tickets for that room until they accept another invitation. An independently shared room code remains valid for the life of the room, subject to the room lock and participant limit.
- While Friends or the poster picker is open, the app checks availability directly with saved friends. Only confirmed friends can request activity. The opt-in payload contains a title and episode. Incoming prompts have bounded concurrency, rate limits and a 90-second timeout. There is no presence service or offline queue.
- Shared bookmarks live in validated, per-profile local storage. A bookmark keys the series by AniList ID with a provider slug fallback, and the group by its sorted set of friend IDs. The library stores the usual show entry and personal progress. Library exports omit social data.
- An empty automatic room leaves solo playback alone. When a friend joins, or anyone after the user copied the room code, the host adopts the loaded episode, position, speed and play state regardless of the activity preview setting. When the last guest and the host's own second device have left, the host releases the local player without stopping it. A dropped connection gets a grace period for reconnection.
- `RoomState.stage` moves from `preparing` through `check` to `started`. The host opens `check` only for files over 1.25 GiB, and each participant derives the buffer it needs from the stage and its own file size. A guest reports its answer as `confirmed` in its status. An answer belongs to one epoch, so a seek before the start asks again.
- `torrent_link` turns a magnet or an `https` `.torrent` link into a clean magnet with the hash, name and public trackers. It refuses private network addresses, also after DNS lookup and redirects. Only this magnet enters the room. The room identifies a link by the slug `torrent-<info hash>`, which keeps it out of the library and bookmarks.
- `RoomSession` owns one `WatchQueue` from `src/lib/room/queue.ts` that also works without a room. While hosting, the host controller uses that same queue and broadcasts it without magnets. An idle host plays queued episodes outside the room. Rust caches it for guests who join later. A guest sends the release to the host, and may remove only its own items. When the current file ends, the host loads the first item through the normal room load.
- A poster invitation takes priority over an existing solo episode. The host waits for acceptance and the matching roster entry before starting the chosen episode. A room change, newer media selection or replacement playback invalidates a pending start. Room synchronization uses the host controller, readiness gate and player reconciler.

## Source organization

The [repository map](../AGENTS.md) links to the feature folders. A screen owns its layout. A domain module owns the rules, types and data for the feature. The app session connects features and gives them callbacks. Tests follow the same folder names.

| Follow an operation | Path through the source |
| --- | --- |
| Render the shell | `src/routes/+page.svelte` → `src/lib/app/StreamsPleaseApp.svelte` → `src/lib/pages/<screen>/` |
| Change a shared interaction | `src/lib/ui/` holds Lily controls, layout and media reveal helpers. `src/app.css` owns tokens and global motion rules. |
| Search or open a series | `catalog/client.ts` → `catalog/coordinator.ts` → `backend/invoke.ts` → `src-tauri/src/catalog/`. `catalog/show-details.svelte.ts` rejects stale responses. |
| Save progress | `app/episodes/progress.svelte.ts` → `library/store.svelte.ts` → `library/resume.ts` or `library/watched.ts` → `library/local-storage.ts` |
| Play an episode | `app/episodes/session.svelte.ts` → `app/playback/episode-engine.svelte.ts` → `torrent/session.ts` → `player/streaming/` → `player/mpv/client.ts` |
| Borrow the player for a trailer | `app/playback/trailer-session.svelte.ts` → `player/trailers/`. Closing it restores only the same active torrent through `player/streaming/restore-episode.ts`. |
| Share playback | `social/together.svelte.ts` → `room/session.svelte.ts` → host or guest controller → `room/playback-plan.ts` → `room/reconcile.ts`. Room controls live in `room/components/`. |
| Play or queue an episode | `social/queue-actions.ts` chooses the action, checks the role and reports missing friends. `room/queue.ts` holds the ordered items and the host's private release data. |
| Call native code | `backend/command-contract.ts` → `backend/invoke.ts` → `src-tauri/src/lib.rs` or `backend/preview/handlers.ts` |
| Serve a local stream | `src-tauri/src/torrent/` selects one file, `server.rs` serves read-only ranges and `../seeding/` manages cache eviction. |

Short frontend paths in this table start at `src/lib/`. `app/session.svelte.ts` constructs the services. `async/` holds generations, operation tracking, serial queues and polling. Keep stateful adapters at the edge so decisions can run in Node with injected time, storage and transport.

Preview uses the same typed command registry. `backend/preview/room.ts` and `social.ts` simulate friends and rooms. Alice has a joinable room by default. Try `?social=request`, `?social=invite` or `?social=sync` for incoming prompts, `?social=visitors` for guests joining, and `?social=empty`, `?social=decline`, `?social=locked` or `?social=offline` for other states.

## Torrent providers and episode selection

The app contains no sources. `src-tauri/src/providers/` interprets a JSON document from an
`https` link that the user enters. The [provider guide](providers.md) describes the format.

`store.rs` keeps the link and the last valid document in app data, protected by the Windows
account on Windows. It downloads the document again at startup when it is older than 24 hours
or the last refresh failed, and a failed refresh keeps the stored document. `validate.rs` rejects a document with the path of
the bad field. A set, refresh or remove emits `provider-config-changed`, after which
`provider-config.svelte.ts` reads the summary again and the catalog drops its provider results.

The WebView sends a provider ID and typed arguments, never a request URL. `template.rs` fills
the placeholders and pins the scheme and host. `http.rs` runs the attempts in order with public
DNS, pacing, a cache and size limits, and follows redirects only to the provider's own hosts. `extract/` turns
JSON, XML and HTML into the same bounded rows.

The ordered `torrentProviders` setting holds an enabled flag per provider ID. IDs outside the
current configuration are kept and ignored. Search requests catalog data, the enabled archive
indexes and the enabled release indexes concurrently. Each result is checked against the series'
titles and aliases. A new search invalidates pending results from the previous search.

`src/lib/torrent/providers.ts` coordinates the providers in settings order. A series
lookup stops early if the first provider covers the known episode count. Otherwise the next
provider fills gaps. Equivalent numbers such as 1 and 01 keep their existing library labels.
Individual archive releases take precedence over explicit batch ranges. Releases from an index
are ranked within each resolution using seeder count, episode specificity, trusted status and
remake status. An outage of one provider leaves the other results usable.

A full page of 75 releases can trigger more specific searches for a batch, a season number or a
complete release. The background Library refresh checks known archive pages for episodes and
preserves complementary episode lists. It also checks the
current season catalog for airing status and finale dates, including the previous season
during the first week of a new season. Matching happens locally by AniList ID.

On a series page, `provider_pack_episodes` can inspect up to three candidate packs to fill gaps.
The backend downloads a size-limited torrent file from the provider's `torrentFile` address, checks the
info hash, private flag, piece count and file paths, and retains only the provider's trackers.
The command returns unique episode numbers. It never starts a download session for the videos.
Verified torrent files are kept in memory for the loaded configuration.

The AniList ID remains the library identity. An archive page is the archive's `pagePrefix`
followed by its slug. A series without an archive page uses
`anilist-<id>` as its local page key. The `catalog_media` command restores metadata by ID
when opening it from the library, a backup or a related series. Confirmed archive matches
can replace that page key while retaining progress.

When `add_magnet` receives an episode, it first checks for a cached torrent. Release magnets
carry the torrent file address as an `xs` hint. Rust downloads it only when it matches the
`torrentFile` template of a configured provider, and rebuilds the URL from the validated ID.
Without a match, or if the file is unavailable, the client retrieves
metadata through the trackers and DHT, so room guests need no configuration. It selects one video index. Ambiguous multi-file matches fail before
playback. Reopening the same hash updates the existing session's selected file. Piece
offsets use the complete file list, while the cache counts bytes already downloaded for
other episodes in the pack. The room protocol already carries the episode number.

### Copying the configuration

`device_provider_offer` asks a linked device for the name and number of providers.
`device_provider_copy` fetches the link after the user chose to copy it, then downloads,
validates and stores the document like a manual entry. The link stays in native code during the copy and out of profile
documents, room messages and logs. `ProviderPrompt` in `src/lib/sync/` asks once per new link
when this device has no configuration, after pairing and playback have ended.

## Episode timeline

`MpvClient` observes mpv's [chapter list](https://mpv.io/manual/stable/#command-interface-chapter-list) as a node alongside the track list. The app consumes property events only. `src/lib/player/episodes/segments.ts` validates chapter order and derives intervals from named chapters and the following boundary. Only a final ending can extend to the end of the file. Episode changes clear the chapters, and trailers have no episode markers.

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
compatible. Details enrichment uses AniList with the configured show archives, independently of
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

Each catalog and torrent provider has a category, `anime` or `general`. The coordinator only asks
catalogs of the requested category, and `ProviderCatalog` only asks torrent providers of the title's
category. Cinemeta is the general catalog and needs no key. It lists movies and series by IMDb ID.
`catalog_popular` returns a page of 50 popular movies or series, optionally of one genre, and `catalog_titles` returns a movie or the seasons of a series.
A title has no AniList ID. Its page key is its identity in the library, ratings, rooms and sync:
`imdb-<id>` for a movie and `imdb-<id>-s<season>` for a season. Never store the number of an IMDb ID
as an AniList ID, because the same number can belong to an anime.

To add another provider, implement and register a native `CatalogAdapter`, declare
its supported capabilities, normalize its data, extend the resolver's explicit source-ID import
where necessary, and add deterministic preview fixtures and tests. Add its settings option to
the normalized priority list; unlisted registry providers are appended automatically. Unsupported
capabilities are skipped without provider-specific coordinator or listing UI branches. The torrent provider order is independent of the catalog provider order.

Browser preview is isolated from desktop caches. Use `?catalogPreview=anilist-offline` to exercise
alternative-provider fallback or `?catalogPreview=offline` for all catalog providers unavailable.
Saved preview results still take precedence; use a fresh browser profile for an uncached fallback.
Remote artwork and trailer embeds still need network access. The preview uses simulated
episode playback. Search for **Fool Night** for a pack from the example index only or **Black Torch** for
overlapping releases. Use `?catalogPreview=index-offline` or `?catalogPreview=archive-offline` to simulate an outage of one provider.
Use `?catalogPreview=index-retry` and play **Fool Night** to switch from an unavailable
release to another pack.
