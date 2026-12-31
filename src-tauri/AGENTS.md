# Native code

- `src/lib.rs` registers plugins and commands. `src/catalog/` owns providers. `src/http_body.rs` bounds response sizes for providers, torrent files and release metadata.
- [Release providers](src/providers/AGENTS.md) interprets the user's provider configuration for searches, show archives and schedules.
- [Torrent playback](src/torrent/AGENTS.md) uses librqbit and the local stream server. `src/seeding/mod.rs` tracks active streams and exposes cache controls.
- `src/vpn/` gives torrents their own WireGuard connection. `config.rs` checks a WireGuard configuration, `draft.rs` converts between a `.conf` file and the form, `store.rs` keeps it in protected app data and never returns saved keys to the WebView. `tunnel.rs` runs WireGuard with a network stack inside the app and `proxy.rs` offers it to librqbit as a local SOCKS5 proxy with a random password. A change applies at once: `TorrentState::apply_vpn` ends the old session before it opens the same torrents on the new route. A dropped tunnel or damaged file must block torrents and never fall back to the normal connection.
- `src/room/` handles rooms and friends. `src/devices/` handles linked devices. `src/profile_sync.rs` chooses the profile store. Keep endpoint keys and ALPNs separate. Never send paths or media.
- `src/runtime.rs` locates bundled binaries. `src/fullscreen.rs` restores the desktop window. `src/mobile.rs` validates player actions for the [Android bridge](mobile/AGENTS.md).
- `src/updates/mod.rs` fetches releases and stores the pending update. `desktop.rs` uses the Tauri updater. `android.rs` selects an APK. Follow `android/commands.rs` to `download.rs` for the file and `progress.rs` for byte counts.
- Validate untrusted input before I/O, bound requests and keep blocking work off async paths. Return actionable `Result<_, String>` errors. Keep the CSP and capabilities narrow.
- Pair command changes with `src/lib/backend/` and its preview. Write focused Rust tests beside the module. Run `npm run verify:native` on Windows. Do not edit `gen/`, `target/`, `lib/` or `vendor/`.
