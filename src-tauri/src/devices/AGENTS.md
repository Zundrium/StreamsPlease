# Linked devices

- `mod.rs` owns Tauri commands, events and endpoint lifetime. Keep the device key and ALPN separate from rooms. Close the endpoint when pairing ends without a link or the last device disconnects.
- `pairing.rs` issues and redeems one-time QR tickets under the links lock. Only the matching ticket may expire a pending offer. `server.rs` limits unknown peers and rechecks membership after reading a request.
- `client.rs` initiates requests and checks replies. `protocol.rs` defines the wire types, size limits and timeouts. Bump the device ALPN for wire changes and keep offering the older ones, so profile sync and handoff work with devices that are not updated yet. Never send media bytes or filesystem paths.
- Linking grants permission to request a room pass. Unknown peers can only pair. Validate received invites and playback before emitting events.
- `ProviderOffer` returns the name and size of the provider configuration. `ProviderUrl` returns its link after the user chose to copy it. Both need the current ALPN, a linked peer and short replies. Validate them on both sides and keep the link out of errors, events and logs. `device_provider_copy` stores it through `providers::set_config`.
- `store.rs` saves the linked profile and protected device links. Check identity and revision before writing. `../profile_sync.rs` routes reads and writes to linked devices or a selected file. Profile merging belongs to `src/lib/sync/`.
- `tests.rs` uses loopback endpoints and temporary profiles to exercise pairing, removal, playback and shutdown. `tests/providers.rs` covers copying the provider configuration and older devices.
