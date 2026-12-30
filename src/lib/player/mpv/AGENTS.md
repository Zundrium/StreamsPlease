# libmpv safety

`client.ts` owns all native calls through `MpvClient` and `MpvCommands`. `options.ts` defines observation formats and startup options. `tracks.ts` normalizes observed tracks. `media-path.ts` matches the expected file.

- Keep both audio and video in the Windows process for application capture. Use the active `tauri-plugin-libmpv` and `tauri-plugin-libmpv-api` pair. The vendored plugin is inactive.
- Never call `getProperty` with `node`. Observe `track-list` and `chapter-list`. Select `aid` and `sid` with strings, including numeric IDs and `no`. Optimistically update the UI and reconcile on the next observation. Never immediately reread tracks.
- Check every native format and argument against the active wrapper and mpv. Only a missing or recreated instance permits the existing single retry. Room sync uses existing commands.
- `0xc0000005` means a native access violation. Trace the last call, eliminate direct node reads, check formats, then reproduce the smallest failing Windows flow. Run static checks and repeat the native action. JS error handling cannot recover the process.

Run `npm run test:desktop -- --trailer` for Windows playback and restoration. Browser tests cannot verify FFI.
