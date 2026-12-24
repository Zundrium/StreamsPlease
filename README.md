<p align="center">
  <img src="docs/assets/logo.png" alt="StreamsPlease logo" width="180">
</p>

<h1 align="center">StreamsPlease</h1>

<p align="center">
  <b>Pick a show, press play, watch it with friends.</b><br>
  A Windows and Android player that streams anime releases from SubsPlease and Nyaa.si over BitTorrent.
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
  <img src="docs/screenshots/app.webp" alt="The SubsPlease tab showing the Fall 2026 season as a grid of posters with next-episode times" width="900">
</p>

---

StreamsPlease searches [SubsPlease](https://subsplease.org/) and [Nyaa.si](https://nyaa.si/) for anime releases. It shows the current season, tells you when the next episode airs, and starts playing an episode while it downloads. There is no file to download first and no separate torrent client or video player to set up.

Everything runs on your own machine. A Rust torrent engine fetches the pieces you are about to watch, and mpv plays them inside the app with the original subtitles and audio tracks.

## Features

### Find a series and choose your sources

- **The season at a glance.** Browse the full season on the AniList tab, including series without a SubsPlease release. Airing status and confirmed SubsPlease matches stack at the bottom left of each poster. Arched covers and centered medals mark the season's top 10. Hover over a season poster with a mouse to see genres and the first two sentences of the synopsis. A tap opens the details directly.
- **The full archive.** Every SubsPlease show and its older episodes stay reachable, also when the metadata providers are down.
- **Rich show pages.** Artwork, synopsis, genres, and scores come from AniList, MyAnimeList, Jikan, or Kitsu, in the order you choose. If one fails, the next one or a saved result takes over.
- **Series timeline.** Choose **Timeline** next to your rating to see related seasons in watch order. Jump to another title, check upcoming premiere dates or mark a season as watched and rate it.
- **Search across seasons.** Search checks the enabled torrent providers alongside the metadata catalog. The results and episode rows show where releases were found.
- **Set episode priority.** Under **Account settings → Providers → Torrent providers**, turn each source on or off and change its position. Both start enabled. SubsPlease gets first choice by default and Nyaa.si fills gaps, including series missing from the archive.
- **Play season packs.** Pick one episode from a full-season torrent. StreamsPlease checks the file list and selects just that video. If a release stalls, **Try next release** switches to the next torrent and steps down in resolution when needed.

### In-app playback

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
- **Optional profile sync.** Scan a QR code under **Account settings → Account → Profile sync** to link your devices directly, or share one private file through Google Drive. Library changes, episode progress, ratings and viewing preferences sync automatically. [Set up profile sync](docs/usage.md#link-devices-with-a-qr-code).

### Discovery

- **Airing.** Go through the season one trailer at a time and mark each show: love it, looks okay, or not for me.
- **Taste badges.** A badge in the bottom-left stack shows your Discovery choice in the library, search results and season catalog. Open the series to change or clear it. Your personal score is separate.
- **Recommendations.** Suggestions based on the shows you loved. Discovery uses confirmed archive matches when SubsPlease is enabled and catalog suggestions when it is off.

### Fair seeding, small footprint

- **Seeds what you watch.** A finished episode seeds until it reaches a share ratio you set (1.5× by default) and is then removed.
- **Bounded cache.** The cache is capped at 10 GB, and the least recently watched episodes go first.
- **Your limits.** Cap the upload rate, and see every cached episode and its upload total in the settings.

## Watch together

Once you have a friend, StreamsPlease goes online and opens a room by default. Choose **Watch together → Friends → Join** to drop into a friend’s room without an invitation. You’ll sync to their current episode and position, even if they’re paused.

- **Add friends.** With no friends, you start offline. Choose **Watch together → Friends → Go online** to exchange friend codes, or right-click a name in a room.
- **Invite friends to watch now.** Right-click a series poster and choose **Watch together**. Pick an episode and friends, then choose **Invite to watch now**. This does not sync the series.
- **Sync a series.** Right-click a poster and choose **Sync with a friend**. Once they accept, the series shows **Synced with** their name and you can both only play it in a room together. Select the badge to unsync.
- **Control who joins.** Lock your room or go offline at any time. In **Account settings → Account → Friends & profile**, you can turn off automatic startup or show your current episode in friends’ lists. That preview is off by default.
- **One host and up to seven guests.** Everyone can play and pause. The host picks the episode and controls seeking and speed. The room waits for people who are loading or buffering. Everyone keeps their own audio and subtitle settings.
- **Shared queue.** Everyone in a room can add episodes. The next one starts when the current one ends.
- **Device privacy.** Your device keeps its own friend code, contacts and synced series, even when you enable profile sync. Each participant downloads the episode independently over BitTorrent. You can still invite guests with a room code.

Both people need to be online in StreamsPlease. First contact uses a public [iroh](https://www.iroh.computer/) relay and connected peers can see each other’s IP addresses. A friend code identifies your device across rooms. Room codes expire when the room closes. See [Watch together](docs/usage.md#watch-together) for the controls and privacy details.

## Install

In version 2.6.0, **Account settings** groups the controls under **Account**, **Playback**, **Ratings**, **Providers** and **Seeding & cache**. Profile sync is at the top of **Account**. The version appears at the bottom of the sidebar. On a phone, tap **Account settings** again to show the menu.

### Windows x64

1. Download `StreamsPlease_<version>_x64-setup.exe` from the [latest release](https://github.com/Zundrium/StreamsPlease/releases/latest).
2. Run the installer and start StreamsPlease.
3. Open **Search**, look up a series you are authorized to watch, and select an episode.

The app checks for a signed update at startup and asks before it downloads one. You can also choose **Check for updates** under **Account settings → Account → App updates**.

### Android 8 or later

Download `StreamsPlease-<version>-android-arm64.apk` from the [latest release](https://github.com/Zundrium/StreamsPlease/releases/latest) for a 64-bit ARM phone. If you are unsure which version to use, choose `StreamsPlease-<version>-android-universal.apk`. Open the APK on your device and confirm installation. Install a newer APK signed with the same key to keep app data. The Windows updater runs only on desktop.

## Build from source

You need Node.js 24 or newer, the stable Rust toolchain, and the [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) for Windows. The repository stores the bundled runtimes with Git LFS.

```powershell
git clone https://github.com/Zundrium/StreamsPlease.git
cd StreamsPlease
npm install
npm run tauri dev
```

`npm run dev` opens a browser preview of the interface with sample data and no native playback.

For Android, follow the [toolchain setup](docs/development.md#android-apks), then run `npm run android` to create a signed ARM64 package in `artifacts/`.

## Documentation

- [Usage](docs/usage.md): the player, the library, the catalog tabs, watch together, and known limitations.
- [Architecture](docs/architecture.md): how the parts fit together, the source layout, and how catalog providers fail over.
- [Development](docs/development.md): requirements, checks, and signed release builds.

## Built with

[Tauri](https://tauri.app/) · [SvelteKit](https://svelte.dev/) · [librqbit](https://github.com/ikatson/rqbit) · [mpv](https://mpv.io/) · [iroh](https://www.iroh.computer/) · [AniList](https://anilist.co/) · [Jikan](https://jikan.moe/) · [Kitsu](https://kitsu.app/)

## Disclaimer

StreamsPlease is a player. It hosts no media, ships with no media, and runs no servers that distribute any.

- Use it only for content you are authorized to access. You are responsible for following the laws that apply where you live.
- BitTorrent uploads the pieces you receive to other peers. Your IP address is visible to those peers and, in a room, to the other participants.
- StreamsPlease is an independent project. It is not affiliated with or endorsed by SubsPlease, Nyaa.si, AniList, AniSkip, MyAnimeList, Jikan, Kitsu, YouTube, or any rights holder. Their names, data, and artwork belong to their owners.
- The software comes without warranty, as stated in the license.

## License

[MIT](LICENSE)

The MIT license covers the StreamsPlease source code. The Windows libmpv (LGPL), yt-dlp and Deno runtimes keep their own licenses. The Android package uses [libmpv-android 1.0.0](https://github.com/jarnedemeulemeester/libmpv-android/tree/v1.0.0) and its bundled native libraries. See the upstream project for its GPL license, sources and build instructions.
