---
name: streamsplease-release
description: Prepare or publish a StreamsPlease GitHub release with matching versions, Android packages and signed Windows updater artifacts.
---

# Release StreamsPlease

Read `docs/development.md` and `.github/workflows/windows-release.yml`. Versions are `v1.0.0` and later. Increment MAJOR for breaking changes, MINOR for user-facing capabilities and PATCH for fixes and maintenance. One release holds the Windows installer and one set of Android packages, which also serve Google TV. Check the last published tag, changes since it, the target commit and remote branch. Preserve any unrelated edits. Publish only when the user requests publication.

1. Align the application version in `package.json`, the two root entries of `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and the `streamsplease` entry in `src-tauri/Cargo.lock`. Check the release tag is unused.
2. Run the verification workflow and relevant native actions against the release source. Review staged files and release notes for actual user-facing changes. Record untested platforms.
3. Build `npm run android -- -Target all` and `npm run android -- -Target universal` on Windows using the existing signing setup. Use `npm run android:verify -- -PreviousVersion <previous>` to check all five packages against the signer and version code of the last ARM64 package. The build script derives the version code. For `v1.0.0` the previous version is 2.18.0. With the verified previous archive in `artifacts/`, run `npm run android:sources -- -FromVersion <previous>` if the player is unchanged. Include matching Android player sources and notices. Never expose signing material or replace an existing key.
4. Push the verified commit and create the versioned GitHub release targeting that commit. Attach the five APKs, their five SHA-256 files and the player source archive. Keep exact filenames for update discovery.
5. Follow the Windows release workflow to completion. Verify the installer, its signature and `latest.json`. Compare the manifest version, installer URL and signature with the published assets. Check the tag resolves to the intended commit.

If a workflow fails, inspect the failing step and correct it before reporting completion. Never move, replace or delete a published tag or release.
