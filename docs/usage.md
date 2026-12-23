# Usage

1. Open **Search** and enter a series title. Select a result to see its episodes and sources.
2. Select **Play** on an episode you have permission to watch. For a season pack, StreamsPlease matches the episode against the file list and selects just that video. Adjacent files can share a torrent piece.
3. Switch embedded audio and subtitles through the player or details panel.
4. Use **External subtitle** to add a local subtitle file.
5. Starting another episode releases the previous torrent. Fully downloaded episodes keep seeding until they reach the target ratio and are then deleted; partial downloads are paused and kept so they can resume quickly. When the cache exceeds 10 GB, the least recently watched episodes that are not playing are removed first. Seeding state and upload totals survive restarts. **Account settings → Seeding & cache** can cap the total upload rate (64 KiB/s minimum, unlimited by default); the header always shows the current total download and upload speed.
6. The Library keeps airing shows at the front of **Watching**. If you still have episodes left, the series stays there for seven days after its finale, then returns to its usual place in Watching. Finishing the series moves it straight to **Completed**. Open a poster for details or adjust the slider below it to change your progress. When you catch up, the episode count changes to a countdown if the next release time is known.
7. Each library show remembers where you stopped in an unwatched episode. Hover over the play button to see the episode and saved position. Starting that episode again resumes from the saved position. The position is saved every 10 seconds and whenever playback pauses. It is cleared once the episode is marked watched, which happens automatically at 80%.

## Opening and ending markers

The blue **Opening** and gold **Ending** bands show where these sections start and end. Play or scrub into a band to see its time range. Markers do not skip anything or change the playback controls.

StreamsPlease reads named chapters such as **OP** and **ED** from the video on your device. A scene after the credits stays outside the ending when it has its own chapter.

For videos with missing markers, enable **Account settings → Preferences → Opening and ending markers → Look up missing markers with AniSkip**. This option starts off. StreamsPlease asks AniList for the series mapping and sends the MyAnimeList series ID, episode number and rounded runtime to [AniSkip](https://api.aniskip.com/docs). Your video, filename and magnet stay on your device during this lookup.

Community timings can differ between releases. The player keeps embedded timings and leaves gaps unmarked if a lookup fails, the edition differs substantially or the episode has no matching data.

## Poster badges

A heart means **Love**, a neutral face means **OK**, and a thumbs-down means **Not for me**. These badges appear at the top left of the poster. On Top 10 posters, the number in the center shows the series rank for the season.

The top right shows **Airing** or **Just finished airing**. The seven days start on the catalog end date. If the date is missing, the library can use the first time it sees an airing show finish. Changing progress or refreshing the library never restarts the week.

The bottom-left **SubsPlease** badge indicates a confirmed archive match. Other sources can still have episodes for a series without the badge. Open the series to check which provider supplies each episode.

Open the series and select your current rating to change it. Choose **Unknown** to clear your rating and remove the badge.

## Torrent providers

Open **Account settings → Preferences → Torrent providers**. Use the switches to choose sources and the arrows or drag handles to set their order. Changes are saved on this device. Both providers start enabled, with SubsPlease first.

Search checks the enabled sources in parallel with the anime catalog. On a series page, the first provider with a valid release wins for each episode. If SubsPlease has episodes 1 and 3 and Nyaa.si has episodes 2 and 3, the default order takes only episode 2 from Nyaa.si. Preferred quality applies within the chosen provider. With both sources off, you can still look up catalog information.

Nyaa.si is an index of releases from multiple groups. Enabling it sends search terms and series titles to its English-translated anime RSS search when needed. The automatic library refresh does not submit your library to Nyaa.si. Open a series to check for new Nyaa.si episodes. Hover over the release information to inspect the release title. A seed count is a snapshot and cannot guarantee playback.

StreamsPlease recognizes individual episodes, number ranges, season labels and complete collections. When you open a series, it can read the file lists of matching Nyaa.si torrents over HTTPS. This also works for older packs that omit the episode range or resolution. A missing resolution appears as **Auto**. Video downloads start when you choose an episode. Files with ambiguous episode numbers are skipped.

Each RSS search checks up to 75 releases. If a full page leaves gaps in a finished series, StreamsPlease can search for the batch, season number and complete collection separately. Unusual file names and packs spanning multiple seasons may still be missed.

If a torrent stalls or cannot start, use **Try another release** when available. It keeps the episode and quality and tries a different torrent from the same provider. **Watch next** keeps using the working pack when it also contains the next episode. In a watch room, the host chooses the shared release.

## Catalog metadata

AniList is preferred by default. Reorder AniList, official MyAnimeList, Jikan, and Kitsu in **Account settings** separately from torrent priority.
The official MyAnimeList API requires your public application **Client ID**, obtained from
[MyAnimeList API settings](https://myanimelist.net/apiconfig). Enter the Client ID, not a client secret
or OAuth token. It is saved locally and sent only to native official MyAnimeList requests as
`X-MAL-CLIENT-ID`. Without it, the official adapter is skipped; Jikan remains a credential-free,
unofficial source of MyAnimeList data.
New requests use the saved order. During an outage, validated saved results take priority over
the next provider. Compact badges beside catalog counts identify failed and replacement providers;
source, cache age, and coverage details are available on the badge. Search results use the shared
poster cards, including archive-only results with saved artwork or a placeholder. Possible SubsPlease matches are labeled for review and never saved as confirmed
identities. Series found only on Nyaa.si support the same library, resume, watched and next-episode controls. Archive titles remain accessible when catalog providers cannot be reached.

The **AniList** tab shows the full season catalog in your preferred catalog provider order.
Use the previous and next controls to browse other seasons. The grid works even when SubsPlease
is off or unreachable. You can add a series before the first episode is available. If the seasonal
catalog fails and SubsPlease is enabled, choose **Browse the archive**. AniList IDs are
the canonical identity for saved shows; the optional SubsPlease slug and numeric ID are
retained only for weekly timing and episode retrieval. Selecting an episode passes the
chosen magnet link to the same local player flow.

The **Discovery** toolbar switches between **Airing** and **Recommendations**. Recommendations
use up to ten of your most recently loved shows, routed through AniList, MyAnimeList, or Jikan
according to provider priority. Discovery uses confirmed matches when SubsPlease is enabled.
With SubsPlease off, Discovery checks each presented catalog title against the remaining enabled source. Reviewed shows are excluded. Seeds stay fixed while you review
the queue; refresh or re-enter the mode to use your latest loves. Recommendation metadata is retained
without requiring AniList details enrichment. Autoplay sits beside the series title, and source/cache
age appears beside its date. Episode lists run newest-first.

Select a trailer from Discovery, Library, or a series page to open it in StreamsPlease's native player. The desktop app asks yt-dlp for the first YouTube result matching `<series title> trailer English subtitles`; AniList's trailer remains the browser-preview fallback. Discovery trailers start inside the page's trailer frame and can be expanded with the theater or full-screen controls. Closing a trailer restores the active episode at its previous position and leaves it paused.

## Watch together

Open **Watch together** next to Account settings in the header. On smaller windows, look for the two-person icon.

### Add a friend

1. Open **Account settings → Preferences → Friends & profile** to change your generated username. The same name appears in rooms and on friend requests. Changing it keeps your identity and contacts.
2. With no friends, StreamsPlease starts offline. Choose **Watch together → Friends → Go online** to exchange codes. Both people need to be online at the same time. The green dot in the header means you can receive invites.
3. Choose **Copy friend code** and share it with the other person. They paste it under **Add by friend code** and choose **Send request**. If the field is hidden, select **Add friend** first.
4. Check the name and ID on the request, then accept or decline. Names can be identical. You can also right-click a participant in the room panel or player and choose **Add friend**.

Your contacts stay on this device. Requests and invitations expire after 90 seconds. There is no offline inbox.

### Join a friend

After you add your first friend, StreamsPlease opens a room for you. From then on, you go online and host automatically at startup. Choose **Friends → Join** beside a friend, then **Join room**. You can join any of their open rooms without waiting for an invitation. Joining another host replaces your room. When you leave or the host closes the room, your automatic room opens again.

Friends who join sync to your current episode and position, even when paused. If nothing is loaded, they wait for you to choose an episode. When the last guest leaves, you can keep watching on your own. The compact player overlay appears when someone joins.

Use **Room → Lock room** to prevent new joins while staying online. Choose **Friends → Go offline** while alone or **Room → End room** to stay offline for the rest of the session. To start offline every time, turn off **Go online at startup** in **Account settings → Preferences → Friends & profile**.

### Choose an episode

- Right-click a series poster and choose **Watch together**, or use the people button on the poster. Select one or more friends, choose an episode, then send the invite. Your friend sees the title, episode, and **Accept & join** or **Decline**. Playback starts once an invited friend joins and the room is ready.
- The **Watching with** badge opens the saved group. Each group has a local bookmark, so watching ahead on your own leaves the group’s place intact. Select another combination of friends to save a different group for the same series. **Save badge** adds a personal reminder without sending an invite. **Remove badge** removes that group’s reminder and shared bookmark.
- **Friends → Invite** sends a pop-up to a friend. If you’re offline, it also opens a room for you.
- To invite someone without adding a friend, open **Room** and copy the invite code. Choose **Host a room** first if you’re offline. The guest pastes it under **Join with a code**. In an automatic room, you can choose **Share episode** for a guest who joined by code. Everyone needs the same room protocol version. Older `sproom1:` codes are incompatible with this release.

### During playback

The small overlay shows a crown next to the host, your own name and everyone’s status. Collapse it with the arrow or select the participant count to open room controls. The host chooses the episode, play, pause, seek, speed, and **Stop for everyone**. Each guest controls their own volume, audio and subtitle tracks, theater mode, and full screen.

The room waits for people who are loading or buffering. The host can select **Play anyway**. A guest who leaves Player, opens a trailer, or hides the window goes away and resyncs on return. The room pauses when the host does the same.

Removing a guest disables **Join** for that person until they accept a new invitation or you open another room. Anyone with the shared room code can still use it, so choose **Lock room** to prevent all new joins. **End room** or closing the host app leaves guests with their episode loaded and paused.

### Privacy

- **Share what I’m watching** is off by default. Turn it on in **Friends & profile** to show your current series and episode in friends’ lists while the player is visible and playing. Friends who join your room always sync to your current episode. Episode invitations also show the chosen title and episode. Your library and viewing history stay private.
- Friend codes start with `spfriend1:`. They identify your device across sessions. Other room participants receive your name and friend code so they can send a request. Knowing a friend code alone does not grant room access. A room invite starts with `sproom2:` and expires when the host ends that room.
- Removing a friend deletes their local contact, associated groups and personal join permission. Removing your last friend closes your automatic room. In a room that stays open, use the room controls to remove an existing guest.
- StreamsPlease protects the device key and friend list with your Windows account. Library exports exclude the device key, contacts and group bookmarks. There is no StreamsPlease account or central friends directory.
- First contact uses a public [iroh](https://www.iroh.computer/) relay. Connections are encrypted and can become direct. The relay can see endpoint IDs and IP addresses. People you connect with can see your IP address. Each guest downloads and seeds the host’s chosen episode over BitTorrent. No video or local file paths travel through the room.

## Known limitations

- Official MyAnimeList queries have deterministic mock HTTP coverage but need a valid Client ID for live verification. Provider request/response fixtures, malformed payloads, identity mapping, pagination, cooldowns, recommendation state, and update consent are covered by the Rust and Node test suites. Mock tests do not prove provider uptime or native trailer/updater safety.

- Simultaneous catalog/mapping outages or unmapped titles can still limit fresh search and seasonal Discovery. Optional details enrichment remains AniList-dependent; SubsPlease details and saved library episodes remain available when SubsPlease is reachable. Jikan and Kitsu listings do not supply AniList relation/prequel or next-airing data; Kitsu listings also lack genres.

- The bundled libmpv integration is currently tested most thoroughly on Windows x86-64; macOS and Linux builds need platform-specific libmpv libraries.
- In this initial version, the UI manages one active episode at a time; the Rust engine can manage multiple torrents.
- **Seeding & cache** manages each torrent as a unit. Removing a season pack clears all episodes cached under its info hash. The download directory and cache limit are fixed.
- StreamsPlease does not open an inbound BitTorrent peer port, so seeding only reaches peers it connects to itself. The watch-together endpoint is separate and exists only while a friends room or watch room is open.
- Watch together has been tested with up to three instances on one Windows PC. Playback drift across different networks and connections through separate firewalls still need testing on two machines.
- A room needs a reachable public iroh relay for the first contact, holds at most 8 participants, has no chat and no guest control, and plays the host's file and quality for everyone. The host and all guests need the same room protocol version. Only Windows is checked.
- Tracker reach and startup speed depend on available peers and network or firewall settings.
