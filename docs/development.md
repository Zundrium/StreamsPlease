# Development

## Requirements

Use Windows-native Node.js 24 or newer, npm, stable Rust, PowerShell 7 (`pwsh`), Git LFS and the [Tauri v2 Windows prerequisites](https://v2.tauri.app/start/prerequisites/). Keep the pinned Windows x64 libmpv, yt-dlp and Deno runtimes in `src-tauri/lib`. If a fresh clone only has LFS pointers, fetch the tracked objects with `git lfs pull`.

Windows playback stays inside `streamsplease.exe` for application-window audio and video capture. yt-dlp and Deno resolve trailers. The active wrappers are `tauri-plugin-libmpv` and `tauri-plugin-libmpv-api`. See [mpv safety](../src/lib/player/mpv/AGENTS.md) before changing playback.

## Setup and checks

From the repository root in Windows PowerShell, install the locked dependencies and launch the app.

```powershell
npm ci
npm run tauri dev
```

Use `npm run dev` for the loopback browser preview with deterministic data. Preview runs the same SvelteKit SPA using `src/lib/backend/preview/`. Try `?catalogPreview=offline` for a provider outage, `?catalogPreview=schedule-offline` for missing weekly times, `?providers=none` for the app without a provider configuration, `?providers=error` for a failed refresh, `?providers=file` for a configuration from a file, `?file=cancel`, `?file=invalid` or `?file=unavailable` for the file picker, or `?social=visitors` for room guests.

Editing from WSL works. Run npm, Cargo and Tauri through Windows PowerShell to keep native packages and artifacts consistent. Replace the final command as needed.

```bash
project_win="$(wslpath -w "$PWD")"
'/mnt/c/Program Files/PowerShell/7/pwsh.exe' -NoProfile -Command \
  "Set-Location -LiteralPath '$project_win'; npm run check; exit \$LASTEXITCODE"
```

| Goal | Windows command |
| --- | --- |
| Check all frontend work, including Edge at desktop and phone sizes | `npm run verify` |
| Check file and function sizes, native access, shared buttons and Svelte types | `npm run check` |
| Inspect only one folder or file | `npm run architecture -- src/lib/player` |
| Run one test or a feature | `npm run test:one -- tests/player/shortcuts.test.ts` or `npm run test:one -- "tests/library/*.test.ts"` |
| Run all Node tests | `npm test` |
| Build the static SPA | `npm run build` |
| Build and test browser preview, or reuse the current build | `npm run test:preview` or `npm run test:browser` |
| Check Rust formatting, tests and compilation with locked dependencies | `npm run verify:native` |
| Run one Rust module’s tests | `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- torrent::` |

`npm run verify` uses the installed Microsoft Edge through Playwright. Browser requests for external images and embeds are blocked during the tests. Failures save a trace and screenshot under `artifacts/browser/`. To run one browser spec after a build, use `npm run test:browser -- settings.spec.ts`.

### Native playback checks

Install `ffmpeg.exe` with the libx264 encoder on the Windows PATH and use a desktop session with WebView2. `npm run test:desktop` opens a Windows Tauri dev window. The test generates a private two-minute video torrent locally with two silent audio tracks and a subtitle. It checks the loopback range server against the file, plays the episode and exercises the track pickers, seeking, speed, mute and fullscreen restoration.

```powershell
npm run test:desktop
npm run test:desktop -- --hdr
npm run test:desktop -- --nearby
npm run test:desktop -- --room
npm run test:desktop -- --trailer
npm run test:desktop -- --vpn
npm run test:desktop -- --room --trailer
```

The runner uses an isolated identifier, temporary application and WebView2 profiles, a loopback Vite server and a random loopback WebView debugging port. It removes the final episode, checks the empty player, closes the windows and removes the temporary profiles afterward.

The `--hdr` option requires libx265 with 10-bit output. It encodes a local HEVC test pattern with PQ transfer, BT.2020 primaries and HDR10 metadata. The test compares the active monitor reported by DXGI with the input and target transfer functions observed in mpv and exercises the app switch. Check brightness, highlights and tone mapping visually on both HDR and SDR screens.

In the browser preview, `?hdr=1` simulates an HDR display and adds a fictional general provider. The tests in `tests/browser/hdr.spec.ts` supply the matching movie through a local Cinemeta response. Add `&hdrPeers=0` for zero seeders or `&hdrPeers=offline` to simulate a failed connection. The preview never enables HDR on the display.

Open `/?loading=demo`, search Anime for **Fool Night** and play episode 01 to see peer discovery, changes in speed and the startup buffer. Use `?loading=waiting` to stay at zero peers or `?loading=metadata` to keep a solo lookup pending. With `?social=visitors&loading=demo`, open Player, wait for Alice and Mika to join, then play the episode to see the three progress bars. The HDR movie fixture offers additional HDR and standard releases when a loading scenario is set. These preview values are simulated.

The room option launches a second app using `artifacts/desktop-target` for its Cargo cache. It exercises iroh, room readiness, queue permissions, host seek, guest playback control and the host leaving the player. The VPN option turns a VPN without a reachable server on and off while a cached episode plays. The trailer option requires the live catalog and YouTube. It plays an official trailer twice, checks episode restoration after each play and cancels another search while it is still pending.

Run `--nearby` separately with an active private IPv4 interface and multicast DNS available. It starts two isolated Windows apps and checks the title bar at small window sizes, local discovery, code comparison, refusal, retry and profile sync. It checks that **My devices** shows both devices online, disconnects one, then checks that the other reports it offline. Both windows only open **My devices**. The disconnected app joins the group of the app that is still linked. The Windows test uses the native desktop discovery backend for both apps.

Repeat the exact affected action in `npm run tauri dev`. For manual local room checks, start a second PowerShell session with a distinct `CARGO_TARGET_DIR` and `npm run tauri dev -- --config src-tauri/tauri.second-instance.conf.json`. Two machines on different networks are needed to verify routing, firewall behavior and drift. Browser preview cannot verify native IPC, media decoding, torrent transport, audio capture or FFI safety.

### Performance measurements

`npm run measure` builds the app and times the TV interface in Edge at 1920×1080 with the processor slowed down six times. It takes about ten minutes. Close other heavy programs first. Each label writes a new file to `artifacts/performance/`.

```powershell
npm run measure -- before
npm run measure -- after
npm run measure -- after-player --only playback
npm run measure -- --compare before after
```

Measure the unchanged code twice to see the noise before judging a change. The preview clock ticks every 250 ms while Android reports the position every 250 ms on a TV and every 150 ms elsewhere, and preview commands add fixed waits. The benchmark says nothing about video decoding.

For the TV itself, connect it with adb and run `npm run android:measure -- -Label tv-before -Seconds 60`. The script restarts the app three times, waits until you start an episode and then records mpv counters, processor use, memory and frame times. It leaves the installed app and its data alone. The counters need an app version that contains `PlaybackCounters.kt`. To read them by hand, run `adb shell setprop log.tag.StreamsPlease DEBUG`, start or resume an episode and use `adb logcat -s StreamsPlease`. Compare TV labels with the same `--compare` command.

## Maintaining the structure

[The project map](../AGENTS.md) points to the ownership guides. Use the nearest test fixture and shared component before adding a new one. The local Lily library lives in `src/lib/ui/` and `components.json` holds its CLI configuration.

For a quick lookup from WSL or Git Bash, choose one path and a short search pattern. The command shows Git status for that path, reads its local guides from parent to child and prints up to 28 lines of matches and context. Narrow the path to see a more specific guide. It makes no source edits and needs only Git and the shell tools.

```bash
sh scripts/locate.sh src/lib/catalog 'cooldown|cacheWarning'
sh scripts/locate.sh tests/room 'host.*pause'
```

`scripts/architecture/` checks authored code under `src/`, `tests/`, `scripts/`, native sources and the build configurations. The 800-line limit counts physical file lines. The 15-line limit includes the declaration, signature, blank lines and closing delimiter. It applies to functions, methods, constructors and callbacks, including test cases. The checker uses syntax trees for Svelte, TypeScript, JavaScript, Rust, Kotlin and PowerShell. Extract a named decision, transformation or effect and keep each statement readable. Generated code, third-party runtimes, dependency locks and vendored packages stay outside the source checks.

### Project skills

| Skill | When to use it |
| --- | --- |
| [UI](../.agents/skills/streamsplease-ui/SKILL.md) | Build a screen or extend an existing Lily control |
| [Backend](../.agents/skills/streamsplease-backend/SKILL.md) | Change a Rust command, typed contract and browser fixture |
| [Add provider](../.agents/skills/add-provider/SKILL.md) | Write and test a provider in a `providers.json` file |
| [Playback](../.agents/skills/streamsplease-playback/SKILL.md) | Verify mpv formats, cancellation and ownership |
| [Verification](../.agents/skills/streamsplease-verify/SKILL.md) | Choose a focused test and the right native checks |
| [Dependencies](../.agents/skills/streamsplease-dependencies/SKILL.md) | Review compatible Tauri, npm and Cargo updates |
| [Release](../.agents/skills/streamsplease-release/SKILL.md) | Publish and verify the installers and updater metadata |

## Android APKs

Build from Windows with PowerShell 7, JDK 17, the Android 36 platform, build tools 35 or newer, platform tools, an Android NDK (tested with r28c), CMake and Ninja. Follow the [Tauri Android prerequisites](https://v2.tauri.app/start/prerequisites/#android). Set `JAVA_HOME`, `ANDROID_HOME` and `NDK_HOME` to the corresponding local folders. Ensure `cmake.exe` and `ninja.exe` are on the search path. The script also searches Visual Studio for Ninja.

```powershell
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
npm run android
```

By default this creates a signed ARM64 release APK and SHA-256 checksum in `artifacts/`. Use one of these commands to build for other devices.

```powershell
npm run android -- -Target all
npm run android -- -Target universal
npm run android -- -Target x86_64
```

`all` produces one package per architecture. `universal` includes all four architectures in one larger APK. Individual targets are `arm64`, `arm`, `x86_64` and `x86`.

For a local prerelease, pass a distinct version such as `npm run android -- -Version 1.1.0-rc.1`. The build script checks the APK manifest before signing. Account settings displays the version from the running Tauri package, including any build-time override.

Android refuses a package with a lower version code. `Get-AndroidVersionCode` in `scripts/android/edition.ps1` computes it as 10,000,000 plus major × 1,000,000, minor × 1,000 and patch, so 1.0.0 gets 11,000,000. The offset keeps every release above the 2.x packages, which used codes up to 2,018,000. All architectures and the universal package share one code. A prerelease has the code of its final version. Minor and patch numbers stop at 999.

The script initializes the generated Android project if needed and uses a separate Gradle home under `%LOCALAPPDATA%\StreamsPleaseTools`. Keep the maintained Android source, manifest overlay and Kotlin build configuration under `src-tauri/mobile`. Tauri regenerates `src-tauri/gen/android`. The app uses the same frontend build as the desktop package.

On the first build the script creates a local signing key in `%LOCALAPPDATA%\StreamsPleaseTools\signing\streamsplease.p12`. The companion `password.dpapi` is protected by the current Windows user account. Keep the key and password secure. Arrange a protected backup while the original Windows account is available. The DPAPI file alone cannot restore access on a different computer. Reuse this key when updating an installation. The Android signing key is independent of the desktop updater key.

Check a release build on a phone or emulator. Exercise embedded audio and subtitles, then pause on a frame with visible subtitles. Rotate between portrait and landscape, enter full screen and use Android Back. Verify that the entire frame remains visible and the playback position stays fixed until you resume. Select a test profile file through Android’s picker, close and reopen the app, change progress, then verify that another linked device receives the change after the storage provider syncs it. Test disconnection and verify the local library remains available.

### Google TV

The same APK runs on phones, tablets and Google TV. `src-tauri/mobile/ApplicationManifest.xml` holds the TV launcher entry, banner and optional hardware features. `npm run android:verify` checks them on every package.

Browser previews support `/?tv` for the full app in TV mode with arrow keys, Enter and Escape as the remote. Open **My devices** at `/?devices=demo` for playing, idle and offline devices. Try `/?nearby=empty` or `/?nearby=blocked` for network failures, `/?nearby=request` for another device that selects this one and `/?nearby=changing` for a device that disappears. Preview devices and codes are fixtures.

On a TV, install the universal APK and open it from the launcher. Check the banner, then use only the remote to search, type, change a setting, play an episode, switch tracks and seek. Check **Back** from every screen. Install an update from inside the app with the unknown apps permission off, then on.

On hardware, open **My devices** on two devices and select each from the other in both directions between Android, Google TV and Windows. Check the displayed name against the list on each platform. A TV should appear as **Android TV**. Decline once, then compare both codes and approve. Repeat over wired Ethernet and Wi-Fi, with the internet disconnected, and with multicast unavailable. Test the QR code and **Enter code** separately. Scan from a TV and a phone in portrait and landscape, tap to focus, use the light, cancel, rotate, leave the app and deny the camera.

Then open a video in a room on a phone or computer and choose **Join here too** on the linked TV. Verify the room name and playhead on both devices, pause and resume from each, seek and open the next video. Use **Continue here** in both directions outside a room. Lock the phone and check that a room it hosts pauses.

### Android HDR checks

On an HDR-capable phone or TV, open **Account settings → Playback** and confirm the reported formats match the active display or HDMI mode. Try a local HDR10 HEVC test clip and an SDR clip in each order. Confirm that the TV actually enters HDR for the HDR clip, text captions remain visible, the picture fits after rotation or fullscreen changes, and speed, mute and volume survive the switch. Try an HDR clip without an HDR filename label. Check that regular playback still works with the preference off and on an SDR display.

### Android release checks

Put the previous release’s ARM64 APK and Android player source archive in `artifacts/`. Verify their SHA-256 digests against the published assets. After building both `all` and `universal`, use that previous version in these commands. For 1.0.0 it is 2.18.0.

```powershell
npm run android:verify -- -PreviousVersion 2.18.0
npm run android:sources -- -FromVersion 2.18.0
```

The first command checks the ID, version, launchers, alignment, signature and checksum of each package. It compares the signer with the previous ARM64 installer and requires a higher version code. The second verifies every source archive against its index and checksums and compares the Android player AAR with the Gradle cache. It updates the release links in a new ZIP and preserves the previous file. A changed player needs matching new sources and notices.

## Windows bundles

To build a desktop bundle with updater artifacts, provide the Tauri signing key through the process environment.

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = 'C:\path\to\streamsplease.key'
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ''
npm run tauri build
```

The public updater key is bundled in `src-tauri/tauri.conf.json`. Keep the corresponding private key outside the repository and configure it as the `TAURI_SIGNING_PRIVATE_KEY` GitHub Actions secret. Configure `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` too when the key is password-protected.

Publishing a GitHub release for a `v<version>` tag triggers the Windows release workflow, including releases published from drafts. The workflow uses its job-scoped GitHub token to upload the NSIS installer (`StreamsPlease_<version>_x64-setup.exe`), its Tauri updater signature and `latest.json`.

If GitHub missed the publication event, run **Windows Release** from `main` in Actions with the existing desktop tag, or use `gh workflow run windows-release.yml --ref main -f tag=v1.0.0` with the intended tag. The workflow builds the tagged commit and rejects other tags, draft releases and releases with a Windows update already attached.

Build Android packages from the same commit on the Windows machine with the existing Android signing key. Run `npm run android -- -Target all` for the individual architectures and `npm run android -- -Target universal` for the combined APK. Run the [Android release checks](#android-release-checks), then attach the signed APKs, their SHA-256 checksums and the Android player source archive to the GitHub release. The Windows workflow only builds desktop packages.

The Android app finds its update by the file name `StreamsPlease-<version>-android-<architecture>.apk`, so keep the names from the build script. It ignores a release until the APK for its architecture is attached.

Release builds check the public GitHub releases API without credentials and use the newest available manifest. Debug builds skip startup update checks. The app asks for approval before downloading an update, then verifies the signature before installation. Choose **Later** to keep using the current version.

Both updaters only offer a higher version, so 2.x installations never see 1.0.0. That update is [a manual install](usage.md#upgrading-from-2x), and later updates are automatic again. The NSIS installer allows it because `bundle.windows.allowDowngrades` defaults to `true`. Keep that default. App data is stored under the application identifier and is only deleted when the user selects that option in the uninstaller.
