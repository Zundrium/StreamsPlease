---
name: streamsplease-verify
description: Select and run focused StreamsPlease tests, preview checks or isolated Windows Tauri smoke tests and identify remaining manual verification.
---

# Choose the narrowest useful check

Read `tests/AGENTS.md`. Run Windows-native tools from the repository root. See `docs/development.md` for prerequisites and the WSL invocation.

| Change | Fast check |
| --- | --- |
| A helper or reducer | `npm run test:one -- tests/library/resume.test.ts` with the relevant path |
| Component or types | `npm run check` |
| UI interaction | `npm run test:preview` or `npm run test:browser` on a fresh build |
| Rust module | `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- torrent::` with the relevant module |
| Native playback | `npm run test:desktop` |
| Room or trailer | `npm run test:desktop -- --room --trailer` |

Prefer the existing fixture or injected clock to a real delay. Test failure and cancellation as well as a successful transition. Keep tests within the same 15-line limit as production helpers. A fixture should make the action and expected result easier to see.

Before shipping, run `npm run verify` and `npm run verify:native` for the affected layers. Inspect the diff, report counts, distinguish browser and native checks and list any remaining device or cross-network checks. Keep logs and captures in ignored `artifacts/`.
