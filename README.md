<p align="center">
  <img src="docs/assets/logo.png" alt="StreamsPlease logo" width="180">
</p>

<h1 align="center">StreamsPlease</h1>

<p align="center">
  <b>Pick a show, press play, watch it with friends.</b><br>
  A Windows and Android player that streams anime over BitTorrent from the sources you add.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-Windows%20x64-111111?style=flat-square" alt="Platform: Windows x64">
  <img src="https://img.shields.io/badge/platform-Android%208%2B-111111?style=flat-square" alt="Platform: Android 8 and later">
  <img src="https://img.shields.io/badge/Tauri-v2-111111?style=flat-square" alt="Tauri v2">
  <img src="https://img.shields.io/badge/player-libmpv-111111?style=flat-square" alt="Player: libmpv">
  <img src="https://img.shields.io/badge/torrents-librqbit-111111?style=flat-square" alt="Torrents: librqbit">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-111111?style=flat-square" alt="MIT license"></a>
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#watch-together">Watch together</a> ·
  <a href="#install">Install</a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="#disclaimer">Disclaimer</a>
</p>

<p align="center">
  <img src="docs/screenshots/app.webp" alt="The AniList tab with a grid of season posters, a top 10 and airing badges" width="900">
</p>

---

StreamsPlease shows the current anime season, tells you when the next episode airs, and starts playing an episode while it downloads. There is no file to download first and no separate torrent client or video player to set up.

The app contains no torrent sources. You add your own with a [provider configuration](docs/providers.md), a JSON file that describes where to look for episodes. Use an `https` link or a file on your device. Without one you can still browse the catalog, keep a library, join rooms and play torrent links.

Everything runs on your own machine. A Rust torrent engine fetches the pieces you are about to watch, and mpv plays them inside the app with the original subtitles and audio tracks.

## Features

### Find a series and choose your sources

- **The season at a glance.** Browse the full season on the AniList tab, including series without a release. Airing status and the name of a matching archive stack at the bottom left of each poster. Arched covers and centered medals mark the season's top 10. Hover over a season poster with a mouse to see genres and the first two sentences of the synopsis. A tap opens the details directly.
- **Your own sources.** Add a [provider configuration](docs/providers.md) under **Account settings → Providers**. It can hold release indexes, which are searched by title, and show archives with a weekly schedule. Copy it to a linked device with one button.
- **Rich show pages.** Artwork, synopsis, genres, and scores come from AniList, MyAnimeList, Jikan, or Kitsu, in the order you choose. If one fails, the next one or a saved result takes over.
- **Series timeline.** Choose **Timeline** next to your rating to see related seasons in watch order. Jump to another title, check upcoming premiere dates or mark a season as watched and rate it.
- **Search across seasons.** Search checks the enabled torrent providers alongside the metadata catalog. The results and episode rows show where releases were found.
- **Set episode priority.** Under **Account settings → Providers → Torrent providers**, turn each provider on or off and change its position. The first one gets first choice and the others fill gaps.
- **Play season packs.** Pick one episode from a full-season torrent. StreamsPlease checks the file list and selects just that video. If a release stalls, **Try next release** switches to the next torrent and steps down in resolution when needed.

### In-app playback

- **VPN for torrents.** Click the shield next to **My devices** and add the WireGuard details of your VPN provider. Downloads and uploads then use their own VPN connection, while the rest of your PC does not. Torrents wait when the VPN drops. Linked devices can copy the VPN.
- **Instant streaming.** Playback starts while the torrent downloads, and seeking jumps the download to the part you want.
- **mpv inside.** Both platforms use in-process libmpv for episodes, including embedded subtitles and multiple audio tracks. Hardware decoding depends on the device.
- **Responsive controls.** Phones get bottom navigation in portrait, touch-sized player controls and a compact landscape layout. The same interface adapts to tablets and resizable desktop windows.
- **Opening and ending markers.** Hover over the blue or gold band on the timeline for its name and times. The player reads named chapters first and uses [AniSkip](https://api.aniskip.com/docs) by default for missing timings. You can turn off lookups in **Account settings → Playback**.
- **Skip intro.** Move the pointer or tap the video during a marked opening to reveal **Skip intro** at the bottom right. It hides with the playback controls.
- **Discord-friendly on Windows.** Video and audio stay in the StreamsPlease window, so screen sharing the app captures both.
- **Next episode.** The player offers the next episode when the ending starts. With no ending marker, it offers the next episode in the last 80 seconds. Playback continues until you choose to switch.
- **Trailers.** Windows plays trailers in the same player. Android uses the trailer provider’s embed or watch page.

### A library that keeps track

- **Watching, Backlog, Completed.** A series stays in Backlog until you finish its first episode. Series synced with a friend appear under **Synced with friends**. Airing shows come first in Watching. If you have episodes left, a series keeps its place for a week after the finale with a **Just finished airing** badge. Finish it sooner and it moves straight to Completed.
- **Next episode countdown.** Once you've watched every available episode of an airing show, its library card shows how long until the next episode if a schedule is available.
- **Resume where you stopped.** The position in an unfinished episode is saved, and an episode counts as watched at 80%.
- **Personal ratings.** Rate a finished series from 1 to 10 and see up to four suggestions for what to watch next. Everyone in a room rates privately. In **Completed**, your score replaces the progress bar. Select **?/10** to rate later.
- **MyAnimeList transfer.** Import ratings from a [MyAnimeList anime list export](https://myanimelist.net/panel.php?go=export) or save scores to XML under **Account settings → Ratings → MyAnimeList**. Turn off automatic prompts in **Ratings**.
- **Continue on another device.** Linked devices show what the other one is playing. **Continue here** pauses it there and picks up at the same second. [How it works](docs/usage.md#continue-on-another-device).
- **Backups.** Export the library to a file and import it again.
- **My devices.** Select the phone and monitor icon next to **Room** to see which linked devices are online, what they’re playing and when they last synced. Open it on two devices on the same network, select one of them, then compare the six digits. You can also use a QR code or share a private profile file through Google Drive. [Link your devices](docs/usage.md#link-your-devices).

### Discovery

- **Airing.** Go through the season one trailer at a time and mark each show: love it, looks okay, or not for me.
- **Taste badges.** A badge in the bottom-left stack shows your Discovery choice in the library, search results and season catalog. Open the series to change or clear it. Your personal score is separate.
- **Recommendations.** Suggestions based on the shows you loved. With a show archive switched on, Discovery uses confirmed archive matches. Otherwise it uses catalog suggestions.

### Fair seeding, small footprint

- **Seeds what you watch.** A finished episode seeds until it reaches a share ratio you set (1.5× by default) and is then removed.
- **Adaptive cache.** StreamsPlease keeps up to 60 GB of episodes and leaves 2 GB free for the device. The least recently watched episodes go first.
- **Your limits.** Cap the upload rate, and see every cached episode and its upload total in the settings.

## Watch together

Once you have a friend, StreamsPlease goes online and opens a room by default. Choose **Friends → Join** to drop into a friend’s room without an invitation. You’ll sync to their current episode and position, even if they’re paused.

- **Add friends.** With no friends, you start offline. Choose **Friends → Go online** to exchange friend codes, or right-click a name in a room.
- **Invite friends to watch now.** Right-click a series poster and choose **Watch together**. Pick an episode and friends, then choose **Invite to watch now**. This does not sync the series.
- **Sync a series.** Right-click a poster and choose **Sync with a friend**. Once they accept, the series shows **Synced with** their name and you can both only play it in a room together. Select the badge to unsync.
- **Control who joins.** Lock your room or go offline at any time. In **Account settings → Account → Friends & profile**, you can turn off automatic startup or show your current episode in friends’ lists. That preview is off by default.
- **One host and up to seven guests.** Everyone can play and pause. The host picks the episode and controls seeking and speed. The room waits for people who are loading or buffering. Everyone keeps their own audio and subtitle settings.
- **Use a TV.** Install the app on Google TV and link it under **My devices**. Choose **Join here too** on the TV to join the room you have open on your phone or computer. [Set up Google TV](docs/usage.md#watch-on-google-tv).
- **Queue.** Add episodes while something plays, alone or with everyone in a room. The next one starts when the current one ends.
- **Torrent links.** When nothing is playing, anyone in a room can paste a magnet link or an `https` link to a `.torrent` file.
- **Preparing and ready check.** You see everyone’s loading progress before a video starts. Files over 1.25 GB start once everyone has selected **Ready**. From the beginning, they first load five minutes for everyone.
- **Device privacy.** Your device keeps its own friend code and synced series, even when you enable profile sync. Directly linked devices also share your friends list. Each friend accepts a new device once. A shared profile file never contains friends. Each participant downloads the episode independently over BitTorrent. You can still invite guests with a room code.

Both people need to be online in StreamsPlease. First contact uses a public [iroh](https://www.iroh.computer/) relay and connected peers can see each other’s IP addresses. A friend code identifies your device across rooms. Room codes expire when the room closes. See [Watch together](docs/usage.md#watch-together) for the controls and privacy details.

## Install

**Account settings** groups the controls under **Account**, **Playback**, **Ratings**, **Providers** and **Seeding & cache**. The version appears at the bottom of the sidebar. On a phone, tap **Account settings** again to show the menu. Manage profile sync from **My devices** in the top bar.

### Windows x64

1. Download `StreamsPlease_<version>_x64-setup.exe` from the [latest release](https://github.com/Zundrium/StreamsPlease/releases/latest).
2. Run the installer and start StreamsPlease.
3. Open **Account settings → Providers** and add the link to your [provider configuration](docs/providers.md) or choose its file.
4. Open **Search**, look up a series you are authorized to watch, and select an episode.

The app checks for a signed update at startup and asks before it downloads one. You can also choose **Check for updates** under **Account settings → Account → App updates**.

### Android 8 or later

Download `StreamsPlease-<version>-android-arm64.apk` from the [latest release](https://github.com/Zundrium/StreamsPlease/releases/latest) for a 64-bit ARM phone. If you are unsure which version to use, choose `StreamsPlease-<version>-android-universal.apk`. Open the APK on your device and confirm installation.

The app checks for a new version at startup and asks before it downloads one. Android then asks you to confirm the installation. The first time, Android also asks you to allow installs from StreamsPlease.

### Google TV and Android TV

The same Android app runs on Google TV and Android TV with your remote. Sideload `StreamsPlease-<version>-android-universal.apk` from the [latest release](https://github.com/Zundrium/StreamsPlease/releases/latest), or the APK that matches your device. Later updates install from inside the app. [Installation and controls](docs/usage.md#watch-on-google-tv)

### Coming from version 2.x

Install this version once by hand over the existing app. [Upgrading from 2.x](docs/usage.md#upgrading-from-2x) has the steps.

## Build from source

You need Node.js 24 or newer, PowerShell 7, the stable Rust toolchain, and the [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) for Windows. The repository stores the bundled runtimes with Git LFS.

```powershell
git clone https://github.com/Zundrium/StreamsPlease.git
cd StreamsPlease
npm ci
npm run tauri dev
```

`npm run dev` opens a browser preview of the interface with sample data and no native playback.

Use `npm run verify` for architecture, Svelte, unit, build and Edge preview checks. `npm run verify:native` runs Rust formatting, tests and compilation. With FFmpeg on the Windows PATH, `npm run test:desktop` plays a locally generated test episode through the actual Tauri app. See [native playback checks](docs/development.md#native-playback-checks) for room and trailer options.

For Android, follow the [toolchain setup](docs/development.md#android-apks), then run `npm run android` to create a signed ARM64 package in `artifacts/`.

## Documentation

- [Usage and known limitations](docs/usage.md)
- [Provider configuration format](docs/providers.md)
- [Feature and source map](AGENTS.md)
- [Architecture and data flow](docs/architecture.md)
- [Development, testing and release builds](docs/development.md)
- [Project skills for recurring tasks](docs/development.md#project-skills)
- [Agent navigation measurements](docs/navigation-benchmark.md)

## Built with

[Tauri](https://tauri.app/) · [SvelteKit](https://svelte.dev/) · [librqbit](https://github.com/ikatson/rqbit) · [mpv](https://mpv.io/) · [iroh](https://www.iroh.computer/) · [AniList](https://anilist.co/) · [Jikan](https://jikan.moe/) · [Kitsu](https://kitsu.app/)

## Disclaimer

StreamsPlease is a player. It hosts, bundles and recommends no sources, ships with no media, and runs no servers that distribute any.

- You are responsible for the sources you add and for what you watch with them. Use the app only for content you are authorized to access, and follow the laws that apply where you live.
- BitTorrent uploads the pieces you receive to other peers. Your IP address is visible to those peers and, in a room, to the other participants. With the built-in VPN on, peers see the address of the VPN server instead. Search, rooms and device sync keep using your normal connection.
- StreamsPlease is an independent project. It is not affiliated with or endorsed by AniList, AniSkip, MyAnimeList, Jikan, Kitsu, YouTube, or any rights holder. Their names, data, and artwork belong to their owners.
- The software comes without warranty, as stated in the license.

## License

[MIT](LICENSE)

The MIT license covers the StreamsPlease source code. The Windows libmpv (LGPL), yt-dlp and Deno runtimes keep their own licenses. The Android package uses [libmpv-android 1.0.0](https://github.com/jarnedemeulemeester/libmpv-android/tree/v1.0.0) and its bundled native libraries. See the upstream project for its GPL license, sources and build instructions.
