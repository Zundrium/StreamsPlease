# Torrent backend

- Start in `mod.rs` for Tauri commands, `TorrentState`, and the seeding lifecycle. `session.rs` restores the cache and DHT state. `server.rs` owns the read-only HTTP API on `127.0.0.1:0`.
- `magnet.rs` owns the playback and room byte limits, v1 hash extraction and boundary tests. `link.rs` and room validation share the stricter room limit. Keep the pasted URL limit separate. Reject file selection through `so` during playback.
- While the VPN is on, `session.rs` sets the proxy and disables DHT, which librqbit would send outside it. librqbit also asks UDP trackers and looks up tracker names directly, so `../vpn/trackers.rs` rewrites every tracker to a reserved address that only the proxy answers. Route magnets, torrent files and saved torrents before the engine sees them. `route_saved` restores the original trackers when the VPN is off.
- `engine.rs` holds the current session. A VPN change replaces it and the stream server, so read the API from `EngineSlot` for each operation and never keep a copy. Work on a stopped session must end through `TorrentEngine::stopped`.
- `status.rs` prepares the playback status with merged piece ranges and rereads them only after new bytes.
- `streaming.rs` reuses a cached torrent or checks metadata from `source.rs` or peers. `source.rs` downloads the torrent file when the magnet's `xs` matches a configured provider and never fetches another `xs`. Its verified torrents belong to one loaded configuration. Preserve the hash checks, original file indices, and single-file selection. `files.rs` checks paths and sizes. `episode.rs` handles naming, packs, and ambiguous episodes.
- `link.rs` turns room input into a shareable magnet. `link/network.rs` enforces public HTTPS, DNS and redirect checks. Use `bencode.rs` to bound nesting before parsing torrent bytes from links, providers or peers.
- In `../seeding/`, `snapshot.rs` reads transfers, `ledger.rs` accumulates uploads across restarts and `overview.rs` prepares the IPC result. `policy.rs` decides when to pause, resume or evict. `reconcile.rs` applies those decisions and `cache.rs` handles files. Protect active streams from pause and removal.

From the repository root, run `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- torrent:: seeding::` with Windows tools. The server test uses a loopback listener and disables DHT.
