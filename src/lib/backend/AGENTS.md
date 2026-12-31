# Backend commands and browser preview

`command-contract.ts` defines command names, arguments, and results. `invoke.ts` routes `callBackend` to Tauri or the browser preview. Keep the contract, Rust registration in `src-tauri/src/lib.rs`, and preview handlers aligned.

- `preview/handlers.ts` combines all handlers and checks coverage through `preview/types.ts`. Load fixtures only in the browser through dynamic imports. Preserve the asynchronous boundary and reject unknown commands.
- `preview/catalog-fixtures.ts` holds shared identities, schedule data, and the `catalogPreview` scenario. `catalog.ts`, `shows.ts`, and `releases.ts` serve provider responses. Use the same IDs and hashes across search, details, ratings, and playback.
- `titles.ts` loads the real Cinemeta catalog through `cinemeta.ts`, which mirrors `src-tauri/src/catalog/cinemeta/media.rs`. It has no fixtures.
- `torrent.ts` and `seeding.ts` simulate selected files and transfers. `devices.ts` owns profile revisions and pairing. `room.ts` and `social.ts` share the preview participants. Cancel pending room events when the session changes.

The Windows Node tests in `tests/backend/` exercise the preview through the command registry. Preview results cannot verify native playback, networking, or permissions.
