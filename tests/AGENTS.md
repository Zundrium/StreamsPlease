# Test map

Use Windows Node 24+ from the repository root. Tests mirror feature folders. `support/` holds shared fakes. `scripts/test-register.mjs` resolves `$lib` and compiles `.svelte.ts`. Use erasable TypeScript for other files.

- One test file runs with `npm run test:one -- tests/player/shortcuts.test.ts`. `npm test` runs all Node tests, including architecture rules.
- `npm run check` enforces size, native access and shared buttons before Svelte diagnostics. `npm run verify` also tests, builds and runs `browser/` in Edge.
- `npm run verify:native` checks Rust formatting, tests and compilation. Rust module tests live beside their code.
- `desktop/` uses isolated Windows Tauri profiles and a synthetic torrent. `npm run test:desktop -- --room --trailer` covers controls, two local instances and a live trailer.
- Recheck the affected native action in Tauri. Use two machines on different networks for routing, reconnects and drift. Browser preview verifies layout and fixtures only.

See [development](../docs/development.md) for requirements and narrower checks.
