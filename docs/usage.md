# Usage

1. Add your [provider configuration](providers.md) under **Account settings → Providers**. StreamsPlease has no sources of its own.
2. Open **Search** and enter a series title. Select a result to see its episodes and sources.
3. Select **Play** on an episode you have permission to watch. For a season pack, StreamsPlease matches the episode against the file list and selects just that video. Adjacent files can share a torrent piece.
4. Open **Volume** in the player to adjust the level or mute the sound. **Audio track** appears when there’s more than one audio track. **Subtitle track** lets you choose captions or turn them off. Moving focus to another control closes the menu.
5. On phones, use the bottom navigation in portrait or the compact top bar in landscape. In the player the navigation fades out together with the controls. Tap the video to bring it back. Android Back closes the current panel or leaves full screen before leaving the page.
6. Starting another episode releases the previous torrent. Completed episodes seed until they reach the target ratio, then the app deletes them. Partial downloads pause so they can resume quickly. The cache holds up to 60 GB and adjusts to leave 2 GB free on the device. The app removes the least recently watched inactive episodes first. Seeding state and upload totals survive restarts. **Account settings → Seeding & cache** shows the current limit and lets you cap uploads (64 KiB/s minimum, unlimited by default).
7. The Library keeps airing shows at the front of **Watching**. If you still have episodes left, the series stays there for seven days after its finale, then returns to its usual place in Watching. Adjust progress below a poster on a computer or phone, or open the series on any device to mark episodes watched or unwatched. Finishing the series moves it to **Completed**.
8. Each library show remembers where you stopped in an unwatched episode. Hover over the play button to see the episode and saved position. Starting that episode again resumes from the saved position. The position is saved every 10 seconds and whenever playback pauses. It is cleared once the episode is marked watched, which happens automatically at 80%.

If a provider reuses a listing for a different AniList series, the details screen disables saving to protect progress on the original series. You can still play episodes. Open the saved series through **Library** to review its progress.

## Upgrading from 2.x

The updater in 2.x does not offer version 1.0.0, because its number is lower. Install it once by hand. Later updates arrive inside the app again.

- **Windows:** close StreamsPlease and run `StreamsPlease_<version>_x64-setup.exe`. It reports that a newer version is installed. Choose **Do not uninstall** to install over it. If you uninstall first, leave **Delete the application data** unchecked.
- **Android and Google TV:** open the APK and confirm the update. Do not uninstall the old app, because that removes its data. If you have the separate **StreamsPlease TV** app, uninstall it after you install the regular app.

Your library, progress, ratings, friends and linked devices stay. Version 2.x had built-in sources, and this version has none. Add a [provider configuration](providers.md) to find episodes again. Shows you saved from an archive in 2.x need that archive in your configuration with an empty `pagePrefix`. Update your friends' apps too.

Update all linked devices together. A linked device that still runs 2.x can refuse to sync with 1.0.0. It then keeps its own data and syncs again after the update.

## Account settings

Select the account icon in the top bar. Choose **Account**, **Playback**, **Ratings**, **Providers** or **Seeding & cache** on the left to see all its controls on the right. The sidebar and form scroll independently. The application version stays at the bottom of the sidebar. On a narrow screen, tap **Account settings** to open the menu. Tap a category to return to the form or use Back to dismiss the menu.

## Profiles

Give everyone who shares the app their own library. Open **Account settings → Account → Profiles** and turn on **Use profiles**. The first profile is the library you already have. Enter a name under **New profile** and choose **Add profile** for each other person, up to 12 profiles in total.

The round avatar at the top right shows whose library is open. Select it and choose a name to switch. With a TV remote, move to the avatar, press **OK**, choose a name and press **OK** again. **Library** also shows the name, for example **Sem’s library**. Switching stops the current video and leaves a room you share with others. Your place is saved first.

- Only the library is separate, including progress and **Love**, **OK** and **Not for me** choices. Ratings, friends, providers and other settings are shared. Friends see the name of the active profile.
- Profiles sync to your [linked devices](#link-your-devices). Each device remembers its own choice, so the TV can show one person’s library while your phone shows another.
- Linked devices on different profiles join a room as separate people. Start a video on one device, then choose **Join** with that person’s name on the other. Devices on the same profile still count as one person. Update all linked devices first.
- **Manage profiles** in the menu opens the settings, where you can rename or remove a profile. Removing one deletes that person’s library on all linked devices. The first profile cannot be removed.
- **Export library** and **Import library** use the active profile.
- Turning **Use profiles** off opens the first library and keeps the others for when you turn it on again.

## While a video loads

When you watch on your own, the player shows the release name, elapsed time and current step. If the magnet has no name, the title and a short part of its ID identify it until the file list arrives. If the player needs to request the list again, it shows the request number and keeps trying.

- **Seeders listed** is the provider's estimate of how many people had the complete release. A dash means the count is unknown.
- **Peers found** counts peers discovered for this torrent. **Connected** counts live connections, including people who have only part of the file. The number of connected peers can exceed the listed seeders.
- **Download** is the current speed. Bytes received can increase before a complete piece is verified. The **Start buffer** counts verified data for the selected video. After the bar fills, the player may still need data from another part of the file to start or resume.

You can keep waiting for a slow release or select **Try different release** at any time. The player tries the next ranked copy and keeps your place. If there are no other results, you can paste a magnet link or an HTTPS link to a torrent file for the same video.

### When a download is too slow

A badge appears in the player if the download can't keep up with the video. It shows how many minutes are ready to play. **Yellow** means less than 10 minutes, **orange** less than 5 and **red** less than 1 or that playback has stopped. Yellow fades with the controls, while orange and red stay visible. **Download stalled** means no data is arriving. The app first checks the speed for about 30 seconds, so a short dip shows nothing. The badge goes away when the download catches up or has enough to reach the end.

If playback keeps buffering for more than 12 seconds, you can choose another release without leaving the player. When the download is already known to be too slow, the choices appear as soon as playback stops. **Try lower quality** opens a smaller copy when one is available. Your position and pause setting stay the same. The app keeps trying the current release until you choose. In a room, the release can't be changed after playback starts.

## Watch in HDR

Open **Account settings → Playback → High dynamic range**. **Prefer HDR on this device** starts on and stays local to each device. The message below the switch shows whether StreamsPlease can use HDR on the current screen.

- On Windows, select the screen you’ll watch on in **Settings → System → Display** and enable **Use HDR**. StreamsPlease follows that setting and leaves other apps alone.
- On Android phones, Google TV and Android TV, the app checks the display mode and hardware decoder. A compatible TV or HDMI connection can switch to HDR when playback starts. Direct HDR playback supports text subtitles. For image-based subtitles or full subtitle styling, turn the preference off and open the video again.

With HDR available, **Series & Movies** asks general providers for HDR first and also looks for a standard copy of the same movie or episode. Anime searches stay the same. Provider order and preferred resolution apply separately to each set, so a 2160p HDR copy can take priority over a 1080p standard copy. A 4K or 10-bit label alone does not identify HDR.

The app skips HDR releases that report zero seeders. While waiting, you can choose **Try next best HDR** or **Try next best standard** when those copies are available. Each button shows the next copy’s quality and listed seed count when known. Switching keeps your resume position and pause setting.

The timer shows how long you’ve waited. The player stays on your chosen release even if no peers connect or the download is slow. If startup fails, **Try again** retries the same release. You can also pick another release yourself. In a room, only the host can change the shared release while everyone loads.

An **HDR** label on the details page comes from the release name. In the player, **HDR** means the video and output use high dynamic range. **HDR → SDR** means the player is converting to standard range. **HDR source** means the player can identify the video but can’t confirm the output.

## Use a VPN for torrents

Click the shield in the top bar. A green dot means the VPN is connected, orange means it is connecting and red means there is a problem.

1. Create a WireGuard key pair at your VPN provider and download its configuration file (`.conf`). Any provider with WireGuard works.
2. Choose the file, or select **Enter manually** and fill in the server yourself.
3. Check both keys. The private key is your own. The public key belongs to the server and is listed under `[Peer]` in the file.
4. Select **Save VPN**. You do not need to restart. A playing episode pauses briefly.

Only torrent downloads and uploads use this VPN. Search, rooms and device sync keep your normal connection. When the VPN drops, torrents wait and never switch to your normal connection. Releases without a tracker cannot be found while the VPN is on.

A linked device can copy the VPN after you confirm it. This copies the private key too. If two devices interrupt each other, give each its own key pair. Windows encrypts the saved VPN for your account. Android keeps it in the private storage of the app.

## Link your devices

Select **My devices** in the top bar, the phone and monitor icon beside **Room**. A green dot means at least one linked device is online. The panel shows each device’s availability, current video and sync status. Choose **Continue here**, **Open paused** or **Join here too** on a device with available playback.

Linked devices sync your library, progress, ratings, viewing preferences and friends directly. You need no account.

1. Connect the two devices to the same local network and open **My devices** on both. Each one is visible to the other while that screen is open.
2. On one of them, select the other under **Devices nearby**. Its name is shown there after **Visible as**.
3. Check all six digits on both screens. If they match, choose **Codes match** on both within a minute. Decline any unexpected request or different code.

The two profiles merge. When a preference or score differs, the device that offered the link normally takes precedence. Only link devices you trust with your profile and playback controls.

If the new device has no provider configuration and the other one does, StreamsPlease asks to [copy it](#copy-the-configuration-to-another-device).

**Online** means the device answered recently, even if it is idle. **Checking…** appears while the app waits for an up-to-date reply. **Offline** means the last check failed. Open StreamsPlease on the other device and choose **Sync now** to check again.

The line at the top says whether all devices are up to date, or which ones are not yet. Each device shows its own status:

- **Up to date at** a time means that device had everything from this one at that moment, and nothing changed here since. An offline device can have changes of its own that this device has not seen yet.
- **Syncing…** appears when an exchange takes longer than a moment.
- **Changes waiting** means this device has changes that the other one has not received yet. They are sent the next time both are online. While you watch, your position only counts when it stays behind for 30 seconds.
- **Waiting for first sync** means the two have not synced since StreamsPlease opened on this device.
- **Last sync failed** shows the reason below it. StreamsPlease tries again by itself, or choose **Sync now**.

Changes from all devices are combined, so episodes you watch on different devices all count. If you change the same item on two devices, the latest change wins.

### Link devices with a QR code

Use the code when a device does not appear in the list. Choose **Show QR code** under **Use a QR code instead** on one device. On your Android phone, choose **Scan QR code** and allow camera access. Tap the preview to focus, or turn on the light in a dark room. On any device you can choose **Enter code** and paste the full code shown under the QR code. Keep that code private. The six digits on the comparison screen only work for visual confirmation.

The code works once and is replaced before it expires after five minutes. It stops working when you close **My devices** or leave the app. To link another device, open **My devices** on it and on a linked one. One device can have up to eight links. Linked devices share their device list, so linking a new device to one of them links it to all of them. Devices that run 1.2.0 or older keep their own list.

Changes sync while StreamsPlease is open on both devices. Edits made while the other device is off merge the next time they connect. Nearby pairing works on a private IPv4 network and the apps remember local addresses while running. After a restart or a network change, they may need an internet connection to find each other through a public [iroh](https://www.iroh.computer/) relay. The connection is encrypted between your devices, and the relay cannot read your profile.

Friends appear on every linked device, but each device has its own friend code. StreamsPlease asks your friends to accept the new device when you are both online. They accept once and see it as a separate entry. If a friend declines or does not answer, choose **Send request** beside their name to ask again. Removing a friend removes them on all linked devices.

Removing a device removes it from all your linked devices. Devices that are offline follow at their next sync, and the removed device then unlinks itself. **Disconnect** removes all links on this device only, so also remove it on one of the others. Every device keeps its local profile. If linking is interrupted, the device that showed the code can list a device that never syncs. Remove that entry and show a new code. A profile uses linked devices or a file, so disconnect one before you choose the other.

## Continue on another device

This works between directly linked devices while StreamsPlease is open on both.

- The bar shows **Playing on** or **Paused on**, the device name, video and position. When it shows a room name, **Join here too** puts both devices in that room. Joining a paused room leaves it paused.
- Outside a room, **Continue here** pauses the other player and continues at the same position. **Open paused** loads a paused video without starting it. Close the bar with the cross to hide it.
- With nothing playing elsewhere, **Library** shows **Continue watching** with your last unfinished episode. This needs no linked device. The show must be in your library.
- Pausing syncs your place right away. While you watch, it syncs every 15 seconds.

The device you continue on downloads the episode itself. Custom torrent links work the same way as episodes.

### Join a room with a second device

When you watch in a room, as host or as guest, your linked devices can join it as you. You don't have to approve this, because you already linked them.

- When you are watching on your own in an automatically opened room, choose **Join here too** on your second device. This also works when the first player is paused. Check the room name on both devices, for example **Sem · 2P9HJD**. The suffix changes each time you open a new room and gives no access to it.
- When a shared session is active, Android can join automatically while StreamsPlease is on screen and nothing is playing or opening on it. A paused video makes way for the room, and its progress is saved first.
- On Windows, or when Android did not join by itself, choose **Join here too**. In the player, the button appears at the top right while your own video is paused.

The second device loads the current video by itself and catches up. The room keeps playing meanwhile, as long as you keep watching on the first device.

Up to three devices can share one place in a room and follow each new video. The room waits for active players that buffer, and **Ready** on one device is enough. When you host, your other devices have guest controls. Keep the host player open and visible. Ending the room stops it for everyone. As a guest, leave the room on the device you stop using.

After you leave the room on Android, close the bar or are removed by the host, that device does not join by itself again until the other one plays something outside a room, or reports that it has played nothing in a room for two minutes. **Join here too** always works. Cancelling while it connects counts as leaving. Starting a video while it joins by itself stops the join and keeps your video. After a lost connection or an unanswered request it tries again every 30 seconds. If joining the room itself keeps failing, for example because it is full, the wait doubles up to 10 minutes.

## Watch on Google TV

The regular Android app also runs on a Google TV Streamer, Google TV or Android TV. You can search, manage your library and play episodes on the TV itself, and link it to your other devices. With a streamer connected over HDMI, the television itself needs no apps. If StreamsPlease is already on your TV, go straight to [Use the remote](#use-the-remote).

### Install on the TV

1. Download `StreamsPlease-<version>-android-universal.apk` from the [latest release](https://github.com/Zundrium/StreamsPlease/releases/latest) onto your phone. The universal APK works on every supported device. You can also use the smaller APK that matches your TV’s architecture.
2. One way to transfer the APK is [Send files to TV](https://play.google.com/store/apps/details?id=com.yablio.sendfilestotv). Install it on the phone and TV, connect both to the same network, choose **Receive** on the TV and **Send** on the phone. Select the APK and the TV.
3. Open the received APK on the TV, using a file manager if needed. If prompted, allow that installer to install unknown apps, confirm installation and turn the permission off again. [Android TV sideloading guide](https://www.androidauthority.com/sideloading-apps-on-android-tv-1189896/)
4. Open **StreamsPlease** from the TV’s apps.

The app checks for updates at startup and asks before it downloads one. You can also choose **Check for updates** under **Account settings → Account → App updates**. For the first update, the TV may open its settings so you can allow StreamsPlease to install unknown apps. Allow it, press **Back** to return and confirm the installation.

### Use the remote

| Button | In the app | While a video plays |
| --- | --- | --- |
| D-pad | Moves between controls | Left and right seek 10 seconds. Up and down show the controls |
| **OK** | Opens or selects the highlighted control | Plays or pauses |
| **Back** | Closes a panel or returns to the previous screen | Hides the controls, then returns to the episode list |
| Play/Pause | Starts or resumes the next episode on a highlighted library poster when available | Plays or pauses |

The D-pad moves straight from poster to poster. Press **OK** to open a title. When it’s playable, **Play** or **Resume** gets focus so you can press **OK** again to start. **Watch together** is in the title’s options.

Open **Volume** and use left and right to adjust the sound. Press **OK** or **Back** to close it. Use up and down to browse audio or subtitles and **OK** to choose. Moving sideways closes the menu and moves to the next control.

Press **OK** on a text field to type. For other sliders, press **OK**, change the value with left and right, then press **OK** again. Tabs and options change only after you press **OK**.

### Link the TV

Link the TV to bring your library, progress and friends to it, and to watch together with your phone or computer.

1. Open **My devices** on the TV and on your phone or computer. Select the TV on your phone or computer, or the other way round. This also works when the phone or computer is already linked to other devices.
2. Check all six digits on both screens. If they match, choose **Codes match** on both within a minute. Use the D-pad and **OK** on the TV.
3. If the TV has no provider configuration, it asks to [copy it](#copy-the-configuration-to-another-device) from the linked device, so you do not have to type its link with the remote.

On an Android phone you can also scan the QR code on the TV. If the TV is missing from the list, keep **My devices** open on both. Check that both use the same network, that VPN is off and that both run version 1.1.1 or later. Version 1.1.0 shows itself only after you choose **Add a device** there, and finds this device with **Find nearby**. A wired TV and a phone on Wi-Fi can work together. Guest networks, client isolation and firewalls can block discovery. [More about linking](#link-your-devices)

### Watch on the TV and another device

- **Join here too** on the TV joins the room your phone or computer has open and catches up to the video. The TV may join a shared session by itself while StreamsPlease is on screen and nothing plays on it.
- **Continue here** outside a room moves the video to the TV at the same position and pauses the other device.

Keep the player open and visible on the device that hosts the room. The room pauses when you close the player, minimize the app or lock the phone. To watch only on the TV, use **Continue here** or start the episode on the TV itself.

The TV downloads the video itself over BitTorrent. Allow time and storage for the download. The other people in the room and torrent peers can see its IP address. [More about joining](#join-a-room-with-a-second-device)

## Sync a profile with Google Drive

Sync starts off. You can use every local library and rating feature without connecting a file. To use a private file, open **My devices → Sync through a file**. If you have direct links, disconnect them first.

1. Sign in to [Drive for desktop](https://support.google.com/drive/answer/10838124?hl=en) on Windows and Google Drive on Android with access to the same private folder.
2. On the device with your current library, choose **Create profile file**. Save `StreamsPlease.profile.json` in that folder. On Android select **Drive** in the [system file picker](https://developer.android.com/training/data-storage/shared/documents-files).
3. Wait for Drive to upload the file. On the second device, select **My devices → Sync through a file → Open existing file** and choose that file. Creating two files with the same name gives you two separate profiles.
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

**Look up missing markers with AniSkip** is on by default. You can switch it off under **Account settings → Playback** on each device. When a marker is missing and lookups are enabled, StreamsPlease asks AniList for the series mapping and sends the MyAnimeList series ID, episode number and rounded runtime to [AniSkip](https://api.aniskip.com/docs). Your video, filename and magnet stay on your device during this lookup.

Community timings can differ between releases. The player keeps embedded timings and leaves gaps unmarked if a lookup fails, the edition differs substantially or the episode has no matching data.

## Poster badges

Series posters use a fixed 2:3 frame. Wide and tall images are cropped around the center so the grid stays aligned as covers load.

On the **AniList** tab, hold the mouse over a season poster to turn it over. The back shows the available genre labels and up to two sentences of the synopsis. Either side opens the series. Moving the mouse away restores the cover. Touch and keyboard users open the details directly. Cards with no genres or synopsis keep showing their cover.

Badges stack at the bottom left of the poster. Your taste badge sits above the airing status and the name of a matching archive when all three apply. A heart means **Love**, a neutral face means **OK**, and a thumbs-down means **Not for me**. On Top 10 posters, a medal centered above the artwork shows the series rank for the season.

**Airing** changes to **Just finished airing** for seven days after the catalog end date. If the date is missing, the library can use the first time it sees an airing show finish. Changing progress or refreshing the library never restarts the week.

The name of an archive on a poster indicates a confirmed match in that [show archive](#torrent-providers). Other providers can still have episodes for a series without this badge. Open the series to check which provider supplies each episode.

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

## Provider configuration

StreamsPlease has no sources of its own, and you are responsible for the sources you add. A provider configuration is a JSON file that describes them, at an `https` link or on your device. The [provider guide](providers.md) explains how to write and host one.

Open **Account settings → Providers → Provider configuration**, paste the link under **Configuration URL** and choose **Add configuration**. The settings then show its name, the number of providers and the time of the last update. The path of the link stays hidden until you choose **Show URL**.

- **Choose file** uses a JSON file from your device instead of a link. StreamsPlease stores a copy and shows **From a file** with its name. Choose the file again after you change it. The button is hidden on a TV without a file picker.
- **Refresh** downloads the file behind a link again. The app also does this at startup when its copy is older than 24 hours. If it fails, the last working version stays in use.
- **Change URL** replaces the configuration once the new file has been checked.
- **Remove** asks for confirmation. Your library and watched progress stay.

Without a configuration, the library, search, episode lists and the archive show **Add a source to find episodes** with the button **Add provider configuration**. The catalog, saved library, rooms and [torrent links](#play-a-torrent-link) keep working. If every provider is off, the message is **All providers are switched off** with the button **Choose providers**.

### Copy the configuration to another device

After you [link a device](#link-your-devices), the one without a configuration asks **Use the provider configuration from** the other device. It shows the name and number of providers. Choose **Use configuration** or **Not now**. The question appears once per link and waits until pairing and playback have ended.

To copy it later, open **Account settings → Providers → Provider configuration** and choose **Copy configuration** beside the device under **Copy from another device**. StreamsPlease asks before it replaces a configuration. Both devices need to be online. If a device runs an older version, update it first.

The link, or the document if you chose a file, goes directly between your devices, and only after you choose to copy it. It never enters a profile file, library export or room. Later changes are not synced.

## Torrent providers

Open **Account settings → Providers → Torrent providers**. Use the switches to choose providers and the arrows or drag handles to set their order. New providers start in the order and position of your configuration file. Your choices sync with your viewing preferences.

A provider can be a release index, which is searched by title, a show archive, which lists its own shows and can have a weekly schedule, or both. Search checks the enabled providers in parallel with the catalog. On a series page, the first provider with a valid release wins for each episode. If the first has episodes 1 and 3 and the second has episodes 2 and 3, only episode 2 comes from the second. Preferred quality applies within the chosen provider. For [HDR playback](#watch-in-hdr), the app checks HDR and standard releases independently.

An enabled release index receives your search terms and the titles of series you open. The automatic library refresh only contacts show archives and does not submit your library to an index. Open a series to check an index for new episodes. Hover over the release information to inspect the release title. A seed count is a snapshot and cannot guarantee playback.

StreamsPlease recognizes individual episodes, number ranges, season labels and complete collections. If a provider offers torrent files, the app can read the file lists of matching packs when you open a series. This also works for older packs that omit the episode range or resolution. A missing resolution appears as **Auto**. Video downloads start when you choose an episode. Files with ambiguous episode numbers are skipped.

Each search uses the first 75 releases unless the configuration sets another number. If a full page leaves gaps in a finished series, StreamsPlease can search for the batch, season number and complete collection separately. Unusual file names and packs spanning multiple seasons may still be missed.

Releases from an index are ordered by total seeders. [While a video loads](#while-a-video-loads), the player shows the release name, with a link when the provider has a public release page. **Try different release** tries your quality first and then lower resolutions. **Watch next** keeps using the working pack when it also contains the next episode. In a watch room, the host chooses the shared release.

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
poster cards, including archive-only results with saved artwork or a placeholder. Possible archive matches are labeled for review and never saved as confirmed
identities. Series found only on a release index support the same library, resume, watched and next-episode controls. Archive titles remain accessible when catalog providers cannot be reached.

In **Search**, choose **Anime** or **Series & Movies**. The **Cinemeta** tab shows popular series and movies. Choose movies or series, pick a genre and load more titles at the bottom. **Filter this list** only looks at the loaded titles, so use **Search** to find any other title. A series opens its seasons, and each season is a separate entry in your library. Only torrent providers of the chosen category are searched. Open a saved season again to refresh its status and episodes.

The **AniList** tab shows the full season catalog in your preferred catalog provider order.
Use the previous and next controls to browse other seasons. The grid works without a provider
configuration and when an archive is unreachable. You can add a series before the first episode is available. If the seasonal
catalog fails and a show archive is enabled, choose **Browse the archive**. AniList IDs are
the canonical identity for saved shows; the optional archive page is
retained only for weekly timing and episode retrieval. Selecting an episode passes the
chosen magnet link to the same local player flow.

The **Discovery** toolbar switches between **Airing** and **Recommendations**. Recommendations
use up to ten of your most recently loved shows, routed through AniList, MyAnimeList, or Jikan
according to provider priority. Discovery uses confirmed matches when a show archive is enabled.
Without one, Discovery checks each presented catalog title against the enabled release indexes. Reviewed shows are excluded. Seeds stay fixed while you review
the queue; refresh or re-enter the mode to use your latest loves. Recommendation metadata is retained
without requiring AniList details enrichment. Autoplay sits beside the series title, and source/cache
age appears beside its date. Episode lists run newest-first.

Select a trailer from Discovery, Library, or a series page to open it in StreamsPlease's native player. The desktop app asks yt-dlp for the first YouTube result matching `<series title> trailer English subtitles`; AniList's trailer remains the browser-preview fallback. Discovery trailers start inside the page's trailer frame and can be expanded with the full-screen control. Closing a trailer restores the active episode at its previous position and leaves it paused.

## Watch together

Open **Room** using the door icon in the top bar, between **My devices** and **Friends**. The two-person icon opens **Friends**, with your friend code, status and friends list. The **Player** also shows room controls on large screens.

The player shows the queue at the top left and the room at the top right. Both fade out with the controls while you watch. With nothing playing, the middle of the player shows your invite code and your friends.

### Add a friend

1. Open **Account settings → Account → Friends & profile** to change your generated username. The same name appears in rooms and on friend requests. Changing it keeps your identity and contacts.
2. With no friends, StreamsPlease starts offline. Choose **Friends → Go online** or open the player to exchange codes. Both people need to be online at the same time. The green dot in the header means you can receive invites.
3. Choose **Copy friend code** and share it with the other person. They paste it under **Add by friend code** and choose **Send request**. If the field is hidden, select **Add friend** first.
4. Check the name and ID on the request, then accept or decline. Names can be identical. You can also right-click a participant in the room panel or player and choose **Add friend**.

Your contacts stay on this device and the devices you link to it. Requests and invitations expire after 90 seconds. There is no offline inbox.

### Join a friend

After you add your first friend, StreamsPlease opens a room for you. From then on, you go online and host automatically at startup. Without friends, your room opens when you open the player. Choose **Friends → Join** beside a friend, then **Join room**. You can join any of their open rooms without waiting for an invitation. Joining another host replaces your room. When you leave or the host closes the room, your automatic room opens again.

Friends who join sync to your current episode and position, even when paused. If nothing is loaded, they wait for you to choose an episode. When the last guest leaves, you can keep watching on your own. The names and status of everyone appear at the top right of the player.

Choose **Lock** in the player to prevent new joins while staying online. Choose **Friends → Go offline** while alone or **End room** in the player to stay offline until you choose **Create room**. To never open a room by itself, turn off **Open a room automatically** in **Account settings → Account → Friends & profile**.

### Choose an episode

- Right-click a series poster and choose **Watch together**, or use the people button on the poster. Select an episode and one or more friends, then choose **Invite to watch now**. Your friend sees the title, episode, and **Accept & join** or **Decline**. Playback starts once an invited friend joins and the room is ready. Watching together does not sync the series. If it isn’t in your library yet, it is added automatically and a short message appears at the top.
- To sync a series, right-click its poster and choose **Sync with a friend**, or use the same button on its details page. Your friend needs to be online to accept. The series then shows **Synced with** their name and appears under **Synced with friends** in both libraries.
- You can only start a synced series in a room with everyone it is synced with. If someone is missing when you choose **Play**, they get an invite and the episode starts once they join. If a friend leaves during an episode, you can finish it. As a guest, you still follow what the host plays.
- Select the **Synced with** badge and choose **Unsync** to play the series freely again. This only changes your side.
- **Invite** beside a friend in the player sends them a pop-up. During a video, choose **Invite friends** first.
- To invite someone without adding a friend, choose **Copy code** in the player. The guest pastes it under **Join a room**. Once you have copied the code, everyone who joins with it follows what you play. Otherwise you can choose **Share episode** for a guest who joined by code. Everyone needs the same room protocol version, so keep StreamsPlease up to date on all devices. Guests [do not need your provider configuration](providers.md#room-guests).

### During playback

The top right shows a crown next to the host, your own name and everyone’s status, with the room controls below. Everyone can play and pause for the whole room. The host chooses the episode, seek and speed. The cross beside the title plays the next episode in the queue, or stops the video for everyone when the queue is empty. If the host has left the player, a guest can pause but not resume. Each guest controls their own volume, audio and subtitle tracks, and full screen.

The room waits for people who are loading or buffering. The host can select **Play anyway**. A guest who leaves Player, opens a trailer, or hides the window goes away and resyncs on return. The room pauses when the host does the same.

Removing a guest disables **Join** for that person until they accept a new invitation or you open another room. Anyone with the shared room code can still use it, so choose **Lock room** to prevent all new joins. **End room** or closing the host app leaves guests with their episode loaded and paused.

### Preparing and ready check

The listed seeder count applies to the shared release. During preparation, each person’s progress bar shows their connected peers and current download speed as soon as their device reports them. If someone watches on two devices, the numbers come from the device represented by the progress bar. These updates stop when playback starts. Everyone in the room needs a compatible app version.

Before a video starts, the player shows how far everyone has loaded. A file up to 1.25 GB starts once everyone has ten seconds. For a larger file, everyone first loads five minutes, or ten seconds when it resumes partway. Then each person selects **Ready** and the video starts by itself. Someone who is away also has to answer. The host can select **Play anyway** to stop waiting for others. Seeking and buffering after the start do not ask again. On Android, the screen stays on while you wait in the player.

### Play a torrent link

When nothing is playing, choose **Play a link** in the player and paste a magnet link or an `https` link to a `.torrent` file. Everyone in the room downloads the video. A link from a guest starts right away unless the host is watching something alone. In that case it goes to the queue.

A torrent with several videos downloads and plays the largest one. Torrents from private trackers are refused. Only the person who pastes a link contacts its website. The others receive the torrent’s hash, name and trackers. Links do not appear in the library.

### Queue episodes

The queue works alone and in a room. An episode has one button. It says **Play** when the player is empty and **Add to queue** when a video is loaded, also when it is paused. In a room, guests always add to the queue. The plus in the queue takes you to your library.

The queue is at the top left of the player and behind the queue button. It holds up to 20 episodes and in a room it shows who added each one. The first one starts when the current episode ends. To start it sooner, remove the current episode with the cross beside its title. Guests can remove the episodes they added, and the host can remove any. Your queue stays when guests leave or the room ends, until you close the app.

### Privacy

- **Share what I’m watching** is off by default. Turn it on in **Friends & profile** to show your current series and episode in friends’ lists while the player is visible and playing. Friends who join your room always sync to your current episode. Episode invitations also show the chosen title and episode. Your library and viewing history stay private.
- Friend codes start with `spfriend1:`. They identify your device across sessions. Other room participants receive your name and friend code so they can send a request. Knowing a friend code alone does not grant room access. A room invite starts with `sproom2:` and expires when the host ends that room.
- Removing a friend deletes their local contact, synced series and personal join permission. Removing your last friend closes your automatic room. In a room that stays open, use the room controls to remove an existing guest.
- Windows protects the device key and friend list with your Windows account. Android keeps them in app-private storage. Library exports and profile files exclude the device key, contacts and synced series. Directly linked devices share contacts over their encrypted connection. Device keys and synced series stay local. There is no StreamsPlease account or central friends directory.
- First contact uses a public [iroh](https://www.iroh.computer/) relay. Connections are encrypted and can become direct. The relay can see endpoint IDs and IP addresses. People you connect with can see your IP address. Each guest downloads and seeds the host’s chosen episode over BitTorrent. No video or local file paths travel through the room.

## Known limitations

- Android pauses the player when the app loses focus. Background work can be suspended by Android. Episode playback uses the in-app player. Trailer availability depends on the provider’s mobile embed or watch page.
- Android document providers must grant persistent read and write access for sync. If access is lost, disconnect and open the same file again. Google Drive transfers can be delayed. The browser preview uses an in-memory sample file.

- Official MyAnimeList queries have deterministic mock HTTP coverage but need a valid Client ID for live verification. Provider request/response fixtures, malformed payloads, identity mapping, pagination, cooldowns, recommendation state, and update consent are covered by the Rust and Node test suites. Mock tests do not prove provider uptime or native trailer/updater safety.

- Simultaneous catalog/mapping outages or unmapped titles can still limit fresh search and seasonal Discovery. Optional details enrichment remains AniList-dependent; archive details and saved library episodes remain available when the archive is reachable. Jikan and Kitsu listings do not supply AniList relation/prequel or next-airing data; Kitsu listings also lack genres.

- The bundled libmpv integration is currently tested most thoroughly on Windows x86-64; macOS and Linux builds need platform-specific libmpv libraries.
- The UI manages one active episode at a time; the Rust engine can manage multiple torrents.
- **Seeding & cache** manages each torrent as a unit. Removing a season pack clears all episodes cached under its info hash. The download directory is fixed. Before starting a video the app checks how much space it still needs. If it won’t fit, you can free space and retry or choose a smaller release.
- StreamsPlease does not open an inbound BitTorrent peer port, so seeding only reaches peers it connects to itself. The watch-together endpoint is separate and exists only while a friends room or watch room is open.
- Watch together has been tested with up to three instances on one Windows PC. Playback drift across different networks and connections through separate firewalls still need testing on two machines.
- A room needs a reachable public iroh relay for the first contact, holds at most 8 participants, has no chat, limits guests to play and pause, and plays the host's file and quality for everyone. The host and all guests need the same room protocol version. Only Windows is checked.
- Tracker reach and startup speed depend on available peers and network or firewall settings.
