---
name: streamsplease-dependencies
description: Review and update StreamsPlease Tauri, npm, Rust or Android packages while preserving platform compatibility and lockfiles.
---

# Update a dependency family

Use Windows-native tools. Identify the direct dependency and its consumers first. Compare installed versions and supported ranges with `npm outdated`, `npm explain <package>`, `cargo tree --manifest-path src-tauri/Cargo.toml -i <crate>` and `npm run tauri info` as applicable.

- Check toolchain requirements, peer ranges, platform APIs and relevant upstream migration notes. Keep the Tauri v2 CLI, JS API, Rust crates and plugins compatible. A libmpv change requires explicit attention to both wrappers and the pinned runtime.
- Prefer scoped updates. Use `npm update <package>` inside an existing range or an intentional version change. Use `cargo update --manifest-path src-tauri/Cargo.toml -p <crate>` for a crate. Inspect transitive changes and preserve lockfiles outside the requested scope.
- Avoid forced peer resolutions. If a security fix requires an incompatible migration, report the affected path, remaining advisory and migration needed. Check both `npm audit` and `npm audit --omit=dev`.
- Confirm a clean `npm ci`, `npm run verify` and `npm run verify:native`. Stop dev processes you started before replacing installed dependencies. Test the changed platforms, including `npm run android` for Android bindings and `npm run test:desktop` for Tauri playback.
- Leave bundled binaries, LFS assets and generated Android files untouched. Document new toolchain requirements and any remaining warnings.
