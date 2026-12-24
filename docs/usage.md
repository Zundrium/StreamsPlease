# Usage

1. Open **Search** and enter a series title. Select a result to see its episodes and sources.
2. Select **Play** on an episode you have permission to watch. For a season pack, StreamsPlease matches the episode against the file list and selects just that video. Adjacent files can share a torrent piece.
3. Switch embedded audio and subtitles through the player or details panel.
4. On phones, use the bottom navigation in portrait or the compact top bar in landscape. Use the full-screen control to hide navigation during playback. Android Back closes the current panel or leaves full screen before leaving the page.
5. Starting another episode releases the previous torrent. Fully downloaded episodes keep seeding until they reach the target ratio and are then deleted; partial downloads are paused and kept so they can resume quickly. When the cache exceeds 10 GB, the least recently watched episodes that are not playing are removed first. Seeding state and upload totals survive restarts. **Account settings → Seeding & cache** can cap the total upload rate (64 KiB/s minimum, unlimited by default); the header always shows the current total download and upload speed.
6. The Library keeps airing shows at the front of **Watching**. If you still have episodes left, the series stays there for seven days after its finale, then returns to its usual place in Watching. While watching, adjust the slider below a poster to change your progress. Finishing the series moves it straight to **Completed** and replaces the slider with your rating. Open the series and mark an episode unwatched to return it to **Watching**. When you catch up, the episode count changes to a countdown if the next release time is known.
7. Each library show remembers where you stopped in an unwatched episode. Hover over the play button to see the episode and saved position. Starting that episode again resumes from the saved position. The position is saved every 10 seconds and whenever playback pauses. It is cleared once the episode is marked watched, which happens automatically at 80%.

## Account settings

Select the account icon in the top bar. Choose **Account**, **Playback**, **Ratings**, **Providers** or **Seeding & cache** on the left to see all its controls on the right. The sidebar and form scroll independently. The application version stays at the bottom of the sidebar. On a narrow screen, tap **Account settings** to open the menu. Tap a category to return to the form or use Back to dismiss the menu.

## Link devices with a QR code

Linked devices sync your library, progress, ratings and viewing preferences directly. You need no account.

1. On the device with your current library, open **Account settings → Account → Profile sync** and choose **Show QR code**.
2. On your Android phone, open the same settings and choose **Scan QR code**. Android asks for camera access the first time. On a computer, choose **Enter code** and paste the code shown under the QR code.
3. Both profiles merge. When a preference or score differs, the device that showed the code normally takes precedence.

The code works once and expires after five minutes. To link another device, choose **Add a device** on a linked one. One device can have up to eight links. A device syncs with the devices it was linked to, and they pass changes on.

Changes sync while StreamsPlease is open on both devices. Edits made while the other device is off are merged the next time both are open. An internet connection is required, because devices find each other through a public [iroh](https://www.iroh.computer/) relay. The connection is encrypted between your devices, and the relay cannot read your profile.

Removing a device stops it from syncing with this one. **Disconnect** removes all links on this device. Both keep the local profile. Remove the link on the other device too. If linking is interrupted, the device that showed the code can list a device that never syncs. Remove that entry and show a new code. A profile uses linked devices or a file, so disconnect one before you choose the other.

## Continue on another device

This works between devices linked with a QR code, while StreamsPlease is open on both.

- When another device plays an episode, a bar shows its name, the episode and the live position. Choose **Continue here** to pause it there and start at the same second on this device.
- A paused episode stays in the bar with the place where you stopped. Close the bar with the cross to hide it.
- With nothing playing elsewhere, **Library** shows **Continue watching** with your last unfinished episode. This needs no linked device. The show must be in your library.
- Pausing syncs your place right away. While you watch, it syncs every 15 seconds.

The device you continue on downloads the episode itself. Episodes you watch in a room are not offered to your other devices. Linked devices need the same device protocol version, so update all of them to version 2.11.0 or later.

## Sync a profile with Google Drive

Sync starts off. You can use every local library and rating feature without connecting a file. Version 2.5.0 and later include **Profile sync** as the first section in **Account settings**.

1. Sign in to [Drive for desktop](https://support.google.com/drive/answer/10838124?hl=en) on Windows and Google Drive on Android with access to the same private folder.
2. On the device with your current library, open **Account settings → Account → Profile sync** and choose **Create profile file**. Save `StreamsPlease.profile.json` in that folder. On Android select **Drive** in the [system file picker](https://developer.android.com/training/data-storage/shared/documents-files).
3. Wait for Drive to upload the file. On the second device, select **Open existing file** in the same settings and choose that file. Creating two files with the same name gives you two separate profiles.
4. Add a series or change a rating. After Drive transfers the change, bring the other app to the foreground or choose **Sync now**. **Last file sync** reports when StreamsPlease last exchanged data with the file. Your provider controls when a change reaches other devices.

Local changes trigger a sync after a short delay. StreamsPlease also checks the file every minute while visible and when you return to the app or reconnect. If the file is temporarily unavailable, continue using your local library. Reopen the app with access to the file to retry. Check sync status before switching devices after an offline session.

The file merges series, watched and unwatched episodes, resume positions, discovery choices, ratings, the rating prompt, display name, video quality, subtitle language and provider preferences. On first connection, existing scores and preferences in the file take precedence for matching items. Later changes are compared by edit time. Keep device clocks accurate. Simultaneous offline edits can cause a cloud provider to create a conflicting copy. Keep both files until you have checked your library.

The file is **readable JSON**. Keep it private. Anyone with access can read your viewing history or change the file. Device keys, friends, bookmarks, downloads, account credentials, client IDs and privacy settings stay on each device. StreamsPlease uses the file access you grant through the operating system. There is no Google developer project or separate StreamsPlease sign-in to configure. Other sync folders or document providers can work if they support repeated reads and writes to the same file.

**Disconnect** stops sync on this device and keeps both the local data and the profile file. To move a profile, disconnect before moving the file, then open its new location. Selecting a file outside a cloud folder lets you use the same feature locally.

## Opening and ending markers

The blue band marks the **Opening** and the gold band marks the **Ending**. Hover over either band with the mouse to see its name and time range. Touch and keyboard seeking work as before.

During a marked opening, move the pointer over the video or tap it to show **Skip intro** at the bottom right. Select it to jump to the end of the opening. The button hides with the controls and returns if you seek back into the opening and reveal the controls again. In a room, only the host can skip the intro.

**Watch next** appears when the ending starts. Without an ending marker the player uses the last 80 seconds. Playback continues through the credits and any extra scenes unless you choose another episode. In a room, only the host can start the next episode.

StreamsPlease reads named chapters such as **OP** and **ED** from the video on your device. A scene after the credits stays outside the ending when it has its own chapter.

From version 2.6.0, **Look up missing markers with AniSkip** is on by default. You can switch it off under **Account settings → Playback** on each device. When a marker is missing and lookups are enabled, StreamsPlease asks AniList for the series mapping and sends the MyAnimeList series ID, episode number and rounded runtime to [AniSkip](https://api.aniskip.com/docs). Your video, filename and magnet stay on your device during this lookup.

Community timings can differ between releases. The player keeps embedded timings and leaves gaps unmarked if a lookup fails, the edition differs substantially or the episode has no matching data.

## Poster badges

Series posters use a fixed 2:3 frame. Wide and tall images are cropped around the center so the grid stays aligned as covers load.

On the **AniList** tab, hold the mouse over a season poster to turn it over. The back shows the available genre labels and up to two sentences of the synopsis. Either side opens the series. Moving the mouse away restores the cover. Touch and keyboard users open the details directly. Cards with no genres or synopsis keep showing their cover.

Badges stack at the bottom left of the poster. Your taste badge sits above the airing status and **SubsPlease** badge when all three apply. A heart means **Love**, a neutral face means **OK**, and a thumbs-down means **Not for me**. On Top 10 posters, a medal centered above the artwork shows the series rank for the season.

**Airing** changes to **Just finished airing** for seven days after the catalog end date. If the date is missing, the library can use the first time it sees an airing show finish. Changing progress or refreshing the library never restarts the week.

The **SubsPlease** badge indicates a confirmed archive match. Other sources can still have episodes for a series without the badge. Open the series to check which provider supplies each episode.

Open the series and select its **Taste status** to change it. Choose **Unknown** to remove the badge. The star percentage shows the catalog average. Your personal score appears on the series page and in the **Completed** section of your library.

## Rate a series

When you finish a series, choose a number from **1** to **10** to save your score. Playback marks an episode watched at 80%. For a completed series, the rating prompt appears when the ending finishes, even if a scene follows it. Without an ending marker, the prompt appears at the end of playback or when you leave. Completing a series with its progress slider or watched switch asks immediately. **Not now** or Escape leaves the score blank.

The host and each guest rate independently. A guest watching a known finale can rate it even without the series in their own library. The room never receives scores. Devices linked to the same private profile file share one set of scores.

Choose **?/10** under a completed series or **Your rating** on its details page to rate later. Choose an existing score to change or clear it. In **Account settings → Ratings**, you can search your scores and turn off **Ask me to rate finished series**. Manual rating stays available.

After you rate a newly completed series, **What to watch next** shows up to four similar titles from your catalog providers. Open a cover for series details. Suggestions use the finished series ID. Your score stays private and is saved even if suggestions are unavailable. Discovery keeps using your separate taste badges.

### Transfer MyAnimeList ratings

1. Sign in to [MyAnimeList’s export page](https://myanimelist.net/panel.php?go=export) and export your anime list.
2. In **Account settings → Ratings → MyAnimeList**, select **Import ratings** and choose the downloaded `.xml.gz` or an uncompressed `.xml`. No Client ID is needed.
3. Check the import counts. **Replace existing ratings** starts off so local scores win. Unrated, repeated and invalid entries are skipped. The import leaves your library and watch history unchanged.

The app reads the file on this device. It accepts up to 10,000 anime entries and 32 MiB before and after decompression. Entries without an AniList match stay searchable under **Your ratings** with their MyAnimeList IDs. If the catalog is unavailable, import the file again later to retry matching. Leave **Replace existing ratings** off to keep your current scores.

**Export XML** saves rated series with unique MyAnimeList IDs, scores and progress. StreamsPlease reports skipped series. This is a separate file from the library JSON backup. Nothing is posted to your MyAnimeList account.

## Torrent providers

Open **Account settings → Providers → Torrent providers**. Use the switches to choose sources and the arrows or drag handles to set their order. Changes are saved on this device. Both providers start enabled, with SubsPlease first.

Search checks the enabled sources in parallel with the anime catalog. On a series page, the first provider with a valid release wins for each episode. If SubsPlease has episodes 1 and 3 and Nyaa.si has episodes 2 and 3, the default order takes only episode 2 from Nyaa.si. Preferred quality applies within the chosen provider. With both sources off, you can still look up catalog information.

Nyaa.si is an index of releases from multiple groups. Enabling it sends search terms and series titles to its English-translated anime search when needed. The automatic library refresh does not submit your library to Nyaa.si. Open a series to check for new Nyaa.si episodes. Hover over the release information to inspect the release title. A seed count is a snapshot and cannot guarantee playback.

StreamsPlease recognizes individual episodes, number ranges, season labels and complete collections. When you open a series, it can read the file lists of matching Nyaa.si torrents over HTTPS. This also works for older packs that omit the episode range or resolution. A missing resolution appears as **Auto**. Video downloads start when you choose an episode. Files with ambiguous episode numbers are skipped.

Each search checks the 75 releases with the most seeders. If the search page cannot be read, StreamsPlease falls back to the RSS feed with the newest 75. If a full page leaves gaps in a finished series, StreamsPlease can search for the batch, season number and complete collection separately. Unusual file names and packs spanning multiple seasons may still be missed.

Nyaa.si releases are ordered by total seeders. If a torrent stalls or cannot start, the player shows its name with a link to its Nyaa.si page. **Try next release** moves to the next torrent for the same episode. It tries your quality first and then lower resolutions. **Watch next** keeps using the working pack when it also contains the next episode. In a watch room, the host chooses the shared release.

## Series timeline

Open a title from Search, the season catalog, the archive or your library. If AniList links it to an anime prequel or sequel, choose **Timeline** in the options below the play button. Options that are not available for a title are grayed out. The blue year and poster border show the title you opened. Choose **First title** to find the beginning. Read from left to right, alternating above and below the line. Select a poster to open its details. Use **Back** to retrace your steps.

The order follows AniList’s prequel and sequel links, so a prequel can come first even if it aired later. Release dates break ties between branches. The timeline leaves out manga, adaptations and side stories. Upcoming titles show the month, season or year when available. **TBA** means there is no confirmed year. When the next episode has an airing time, a separate countdown appears above the detail page controls.

Drag, swipe or use the arrow buttons to see more titles. With a poster focused, use **Left**, **Right**, **Home** or **End** to move and **Enter** to open it. **Escape** closes the overlay. If AniList cannot load the whole timeline, you can still open the titles already shown or select **Retry**.

Hover over a poster or focus it with the keyboard to see your progress and your grade for a completed title. Choose **Mark as watched** on a poster or the detail page to add that installment to **Completed**. If rating prompts are enabled and you haven't rated it yet, you can give it a score or choose **Not now**. Either choice returns you to the same view without showing recommendations.

## Catalog metadata

AniList is preferred by default. Reorder AniList, official MyAnimeList, Jikan, and Kitsu in **Account settings → Providers → Catalog provider order** separately from torrent priority.
The official MyAnimeList API requires your public application **Client ID**, obtained from
[MyAnimeList API settings](https://myanimelist.net/apiconfig). Enter it under **Account settings → Providers → Official MyAnimeList access**. Keep your client secret
and OAuth token private. The public ID is saved locally and sent only to native official MyAnimeList requests as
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

1. Open **Account settings → Account → Friends & profile** to change your generated username. The same name appears in rooms and on friend requests. Changing it keeps your identity and contacts.
2. With no friends, StreamsPlease starts offline. Choose **Watch together → Friends → Go online** to exchange codes. Both people need to be online at the same time. The green dot in the header means you can receive invites.
3. Choose **Copy friend code** and share it with the other person. They paste it under **Add by friend code** and choose **Send request**. If the field is hidden, select **Add friend** first.
4. Check the name and ID on the request, then accept or decline. Names can be identical. You can also right-click a participant in the room panel or player and choose **Add friend**.

Your contacts stay on this device. Requests and invitations expire after 90 seconds. There is no offline inbox.

### Join a friend

After you add your first friend, StreamsPlease opens a room for you. From then on, you go online and host automatically at startup. Choose **Friends → Join** beside a friend, then **Join room**. You can join any of their open rooms without waiting for an invitation. Joining another host replaces your room. When you leave or the host closes the room, your automatic room opens again.

Friends who join sync to your current episode and position, even when paused. If nothing is loaded, they wait for you to choose an episode. When the last guest leaves, you can keep watching on your own. The compact player overlay appears when someone joins.

Use **Room → Lock room** to prevent new joins while staying online. Choose **Friends → Go offline** while alone or **Room → End room** to stay offline for the rest of the session. To start offline every time, turn off **Go online at startup** in **Account settings → Account → Friends & profile**.

### Choose an episode

- Right-click a series poster and choose **Watch together**, or use the people button on the poster. Select an episode and one or more friends, then choose **Invite to watch now**. Your friend sees the title, episode, and **Accept & join** or **Decline**. Playback starts once an invited friend joins and the room is ready. Watching together does not sync the series. If it isn’t in your library yet, it is added automatically and a short message appears at the top.
- To sync a series, right-click its poster and choose **Sync with a friend**, or use the same button on its details page. Your friend needs to be online to accept. The series then shows **Synced with** their name and appears under **Synced with friends** in both libraries.
- You can only start a synced series in a room with everyone it is synced with. If someone is missing when you choose **Play**, they get an invite and the episode starts once they join. If a friend leaves during an episode, you can finish it. As a guest, you still follow what the host plays.
- Select the **Synced with** badge and choose **Unsync** to play the series freely again. This only changes your side. Links saved by older versions become synced series.
- **Friends → Invite** sends a pop-up to a friend. If you’re offline, it also opens a room for you.
- To invite someone without adding a friend, open **Room** and copy the invite code. Choose **Host a room** first if you’re offline. The guest pastes it under **Join with a code**. In an automatic room, you can choose **Share episode** for a guest who joined by code. Everyone needs the same room protocol version. Rooms and friend requests from version 2.12.0 do not connect to older versions.

### During playback

The small overlay shows a crown next to the host, your own name and everyone’s status. Collapse it with the arrow or select the participant count to open room controls. It hides together with the player controls. Everyone can play and pause for the whole room. The host chooses the episode, seek, speed, and **Stop for everyone**. If the host has left the player, a guest can pause but not resume. Each guest controls their own volume, audio and subtitle tracks, theater mode, and full screen.

The room waits for people who are loading or buffering. The host can select **Play anyway**. A guest who leaves Player, opens a trailer, or hides the window goes away and resyncs on return. The room pauses when the host does the same.

Removing a guest disables **Join** for that person until they accept a new invitation or you open another room. Anyone with the shared room code can still use it, so choose **Lock room** to prevent all new joins. **End room** or closing the host app leaves guests with their episode loaded and paused.

### Queue episodes together

Everyone in a room can add episodes. Open a series and choose the list button beside an episode, or open the queue in the player and add the suggested next episode. When a guest chooses **Play**, the episode goes to the queue too.

The queue appears under **Room** and behind the queue button in the player. It shows who added each episode and holds up to 20. The first one starts when the current episode ends. Guests can remove the episodes they added. The host can remove any episode or play one right away. The queue ends with the room, and an automatic room clears it when the last guest leaves.

### Privacy

- **Share what I’m watching** is off by default. Turn it on in **Friends & profile** to show your current series and episode in friends’ lists while the player is visible and playing. Friends who join your room always sync to your current episode. Episode invitations also show the chosen title and episode. Your library and viewing history stay private.
- Friend codes start with `spfriend1:`. They identify your device across sessions. Other room participants receive your name and friend code so they can send a request. Knowing a friend code alone does not grant room access. A room invite starts with `sproom2:` and expires when the host ends that room.
- Removing a friend deletes their local contact, synced series and personal join permission. Removing your last friend closes your automatic room. In a room that stays open, use the room controls to remove an existing guest.
- Windows protects the device key and friend list with your Windows account. Android keeps them in app-private storage. Library exports and profile sync exclude the device key, contacts and synced series. There is no StreamsPlease account or central friends directory.
- First contact uses a public [iroh](https://www.iroh.computer/) relay. Connections are encrypted and can become direct. The relay can see endpoint IDs and IP addresses. People you connect with can see your IP address. Each guest downloads and seeds the host’s chosen episode over BitTorrent. No video or local file paths travel through the room.

## Known limitations

- Android pauses the player when the app loses focus. Background work can be suspended by Android. Episode playback uses the in-app player. Trailer availability depends on the provider’s mobile embed or watch page.
- Android document providers must grant persistent read and write access for sync. If access is lost, disconnect and open the same file again. Google Drive transfers can be delayed. The browser preview uses an in-memory sample file.

- Official MyAnimeList queries have deterministic mock HTTP coverage but need a valid Client ID for live verification. Provider request/response fixtures, malformed payloads, identity mapping, pagination, cooldowns, recommendation state, and update consent are covered by the Rust and Node test suites. Mock tests do not prove provider uptime or native trailer/updater safety.

- Simultaneous catalog/mapping outages or unmapped titles can still limit fresh search and seasonal Discovery. Optional details enrichment remains AniList-dependent; SubsPlease details and saved library episodes remain available when SubsPlease is reachable. Jikan and Kitsu listings do not supply AniList relation/prequel or next-airing data; Kitsu listings also lack genres.

- The bundled libmpv integration is currently tested most thoroughly on Windows x86-64; macOS and Linux builds need platform-specific libmpv libraries.
- In this initial version, the UI manages one active episode at a time; the Rust engine can manage multiple torrents.
- **Seeding & cache** manages each torrent as a unit. Removing a season pack clears all episodes cached under its info hash. The download directory and cache limit are fixed.
- StreamsPlease does not open an inbound BitTorrent peer port, so seeding only reaches peers it connects to itself. The watch-together endpoint is separate and exists only while a friends room or watch room is open.
- Watch together has been tested with up to three instances on one Windows PC. Playback drift across different networks and connections through separate firewalls still need testing on two machines.
- A room needs a reachable public iroh relay for the first contact, holds at most 8 participants, has no chat, limits guests to play and pause, and plays the host's file and quality for everyone. The host and all guests need the same room protocol version. Only Windows is checked.
- Tracker reach and startup speed depend on available peers and network or firewall settings.
