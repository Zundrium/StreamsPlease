# Rooms and friends

- Start in `mod.rs` for the Tauri commands and session generation. Hosting, joining and going online in Friends share one session slot. Close an endpoint that loses the race to install.
- `host/listener.rs` reads the first frame. `host/seats.rs` checks tickets, passes and capacity. `host/peers.rs` admits connections and forwards events. `host.rs` owns the cached state, roster and queue.
- A connection ID identifies a peer. Check its link generation before forwarding or dropping it. A person ID owns a seat and queue entries. A pass adds a device to that person. Person 0 is the host and their extra device has guest controls.
- `linked.rs` and `host/linked.rs` give a linked device on another library profile a ticket of its own, never a pass. A party is the hash of the device group and the profile, so one ticket leads every device on that profile to one seat. A guest asks the host for that ticket over its own ALPN, which proves itself with its pass and leaves the room protocol unchanged. A lock, a full room and a removal apply. A removal covers the whole party.
- `shared` marks devices that were seated through a pass or a party. An ordinary ticket never returns them to that seat, because they may have switched profiles.
- `guest.rs` handles welcome, reconnect and host loss. `transport.rs` runs the streams. `protocol.rs` defines frames and limits. Keep both directions validated in `protocol/validation.rs` and bump the room ALPN for wire changes.
- `friends.rs` exposes commands. `identity.rs` stores trusted IDs. `social/` handles incoming requests, prompts and outgoing replies. Verify friend codes against the connected peer before sharing activity or issuing a ticket.
- Keep media bytes and paths out of room traffic. Playback decisions live in `src/lib/room/`. Loopback tests in `tests.rs` cover roles and reconnects. Real routing and drift need two machines on different networks.
