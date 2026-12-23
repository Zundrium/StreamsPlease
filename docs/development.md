# Development

## Requirements

- Node.js 24 or newer (including the built-in TypeScript regression test runner);
- the current stable Rust toolchain;
- the Tauri v2 platform prerequisites (on Windows: WebView2 and MSVC build tools);
- the bundled libmpv, yt-dlp, and Deno runtimes in `src-tauri/lib` (included in this checkout for Windows x86-64).

StreamsPlease loads libmpv into `streamsplease.exe` instead of playing media in a WebView iframe or launching a separate player process. This keeps episode and trailer audio in StreamsPlease's Windows audio session so application-window streaming tools such as Discord can capture it reliably. yt-dlp and Deno are only used to resolve trailer media URLs; they do not render or output audio.

## Setup and checks

```powershell
npm install
npx tauri-plugin-libmpv-api setup-lib # only needed if src-tauri/lib is absent
npm run tauri dev
```

To open the browser preview only:

```powershell
npm run dev
```

Checks:

```powershell
npm run check
npm test
npm run build
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo fmt --manifest-path src-tauri/mobile/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --manifest-path src-tauri/Cargo.toml
```

The frontend uses Svelte 5/SvelteKit in SPA mode with the static adapter. All interactive
controls and surfaces come from the locally installed Lily component source in
`src/lib/components/ui`; `components.json` stores the Lily CLI configuration.

Playback uses `tauri-plugin-libmpv` and its MPL-2.0 wrapper. The Windows runtime is an LGPL libmpv build and is bundled from `src-tauri/lib`; Tauri copies that directory, including the pinned trailer resolver, into desktop packages. The frontend serializes initialization and retries once if the native player instance is recreated.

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

For a local prerelease, pass a distinct version such as `npm run android -- -Version 2.5.1-rc.1`. The build script checks the APK manifest before signing. Account settings displays the version from the running Tauri package, including any build-time override.

The script initializes the generated Android project if needed and uses a separate Gradle home under `%LOCALAPPDATA%\StreamsPleaseTools`. Keep the maintained Android source, manifest overlay and Kotlin build configuration under `src-tauri/mobile`. Tauri regenerates `src-tauri/gen/android`. The app uses the same frontend build as the desktop package.

On the first build the script creates a local signing key in `%LOCALAPPDATA%\StreamsPleaseTools\signing\streamsplease.p12`. The companion `password.dpapi` is protected by the current Windows user account. Keep the key and password secure. Arrange a protected backup while the original Windows account is available. The DPAPI file alone cannot restore access on a different computer. Reuse this key when updating an installation. The Android signing key is independent of the desktop updater key.

Check a release build on a phone or emulator. Exercise embedded audio and subtitles, then pause on a frame with visible subtitles. Rotate between portrait and landscape, enter full screen and use Android Back. Verify that the entire frame remains visible and the playback position stays fixed until you resume. Select a test profile file through Android’s picker, close and reopen the app, change progress, then verify that another linked device receives the change after the storage provider syncs it. Test disconnection and verify the local library remains available.

## Windows bundles

To build a desktop bundle with updater artifacts, provide the Tauri signing key through the process environment.

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = 'C:\path\to\streamsplease.key'
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ''
npm run tauri build
```

The public updater key is bundled in `src-tauri/tauri.conf.json`. Keep the corresponding private key outside the repository and configure it as the `TAURI_SIGNING_PRIVATE_KEY` GitHub Actions secret. Configure `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` too when the key is password-protected.

Creating a GitHub release for a version tag triggers the Windows release workflow. The workflow uses its job-scoped GitHub token to upload the NSIS installer (`StreamsPlease_<version>_x64-setup.exe`), its Tauri updater signature and `latest.json`.

Build Android packages from the same tag on the Windows machine with the existing Android signing key. Run `npm run android -- -Target all` for the individual architectures and `npm run android -- -Target universal` for the combined APK. Attach the signed APKs for that version and their SHA-256 checksums to the GitHub release. The Windows workflow only builds desktop packages.

Release builds check the public GitHub releases API without credentials and use the newest available manifest. Debug builds skip startup update checks. The app asks for approval before downloading an update, then verifies the signature before installation. Choose **Later** to keep using the current version. Versions older than 0.6.0 still use their original automatic-update behavior when upgrading to this version.
