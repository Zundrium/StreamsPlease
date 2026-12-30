---
name: streamsplease-backend
description: Add or change a StreamsPlease Tauri command, native validator, provider operation or typed browser preview handler.
---

# Trace a command end to end

Search for the command name in `src-tauri/src/lib.rs` and `src/lib/backend/command-contract.ts`. Follow one existing handler in that domain. Reuse its parser, HTTP layer, typed response or state before adding another abstraction.

- Keep native logic beside the relevant Rust module. Validate IPC values, IDs, paths and network input before I/O. Use bounded reads, timeouts and actionable errors. Keep blocking work off asynchronous paths.
- Keep the transport thin. Move a decision that needs edge-case tests into a pure helper. Add adjacent Rust tests for valid, malformed and boundary input. Retain the read-only loopback torrent listener and scoped room and device protocols.
- When the contract changes, update the Rust handler and registration, the feature types, `command-contract.ts`, `preview/` implementation and tests together. Preserve casing and nullability. Call through `callBackend`.
- Give preview responses consistent identifiers across flows. Test success, stale responses and failure handling without live providers. Keep external provider failures local to the feature.
- Run `npm run verify:native` and `npm run verify` for IPC changes. Confirm the affected command through Tauri. Read the local room, device or mpv guide before changing those boundaries.

The command and fixture map is in `src/lib/backend/AGENTS.md`. See `docs/development.md` for Windows setup.
