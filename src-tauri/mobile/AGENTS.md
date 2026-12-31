# Android bridge

`src/lib.rs` registers the Tauri plugin. `../src/mobile.rs` validates typed player actions and restricts media to the active loopback torrent route. Keep the Rust and Kotlin command names aligned.

Kotlin sources live in `android/src/main/java/app/streamsplease/bridge/`.

- `StreamsPlugin.kt` owns commands, picker callbacks, QR scanning and lifecycle dispatch. Run UI work on the activity thread and file operations on the shared single-thread executor.
- `PlaybackWindow.kt` handles insets, orientation and screen flags. `VideoPlayer.kt` owns the in-process engine, viewport and audio focus.
- `VideoOutput.kt` picks the video view. `TextureOutput.kt` serves phones and tablets. `SurfaceOutput.kt` serves TVs with a separate layer below the WebView. Each owns its surface and calls `VideoPlayer.kt` to detach it from mpv before the destroy callback returns. Hide the TV view by moving it, since `INVISIBLE` destroys its surface.
- `MpvConfiguration.kt` sets options, the cheaper TV options and observation formats. `MpvEvents.kt` drops stale events and reads bounded track and chapter fields when notified. Keep track IDs as strings and retain the existing property formats.
- `ScannerActivity.kt` lays out the QR scanner on the capture activity of zxing-android-embedded, which releases the camera in `onPause`. `ScannerFocus.kt` keeps continuous focus and sweeps once in auto mode after five seconds or a tap. It touches the camera only on the camera thread. `ScannerPreview.kt` maps taps and asks for a detailed preview.
- `DocumentStore.kt` checks content URIs, persisted profile permissions and document sizes. A provider configuration is read once without a persisted permission. `StreamsPlugin.kt` ignores the TV stub when it checks for a file picker. `UpdateInstaller.kt` verifies the APK digest before launching the installer while resumed. On a TV it first asks for the unknown apps permission.

One APK serves phones, tablets and Google TV. Keep the Leanback launcher and optional hardware features in `ApplicationManifest.xml`. `StreamsPlugin.kt` detects a TV and forwards its remote keys.

Use the Windows Android toolchain described in `../../docs/development.md`. Check playback, rotation, pause, track changes and disposal on an Android device when touching the player.
