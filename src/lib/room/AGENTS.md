# Watch rooms

- Start in `session.svelte.ts` for opening, replacing and closing rooms. Check the generation before applying a delayed result. `components/` holds the controls, queue and overlay. See `queue.ts` for ownership and `../social/queue-actions.ts` for user actions.
- `transport.ts` owns the backend channel. `protocol.ts` narrows events from unknown values. Keep wire shapes aligned with `src-tauri/src/room/protocol.rs` and the browser preview.
- `host-controller.ts` owns state and queue changes. `host-broadcasts.ts` sends updates. `guest-controller.ts` sends requests. A connection identifies a peer. A person owns a queue item and a roster seat, even when two devices watch together. A linked device on another library profile is another person.
- `clock.ts` estimates host time. `readiness.ts` checks buffering. `playback-plan.ts` chooses playback actions and `reconcile.ts` runs them through the playback port. Keep the controllers independent of Svelte and Tauri.
- `tests/room/` uses fake time, players and transport. Check real routing, drift and reconnects on two machines on different networks.
