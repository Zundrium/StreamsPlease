# StreamsPlease map

Start with one lookup from the root. In WSL or Git Bash, `sh scripts/locate.sh <path> 'symbol|label'` shows scoped Git status, applicable guides and a short search with context. Otherwise combine those three reads by hand. Tests mirror features in `tests/<feature>/`.

| Change | Path |
| --- | --- |
| App wiring or one screen | `src/lib/app` or `src/lib/pages/<screen>` |
| Shared Lily controls, styles | `src/lib/ui`, `src/app.css` |
| Library and progress | `src/lib/library` |
| Search, schedule, discovery | `src/lib/catalog`, `src/lib/discovery` |
| Player | `src/lib/player/{controls,episodes,streaming,mpv,trailers,android}` |
| Release selection, torrent sessions | `src/lib/torrent` |
| Room, friends, linked devices | `src/lib/{room,social,sync}` |
| Preferences, ratings, updates | `src/lib/{settings,ratings,updates}` |
| Tauri IPC and browser fixtures | `src/lib/backend` |
| Rust backend | `src-tauri/src/{catalog,torrent,seeding,room,devices,updates}` |
| Native Android bridge | `src-tauri/mobile` |

- Read the local `AGENTS.md` and check Git status before edits. Preserve LF and existing changes. Leave generated, vendored and LFS files alone.
- Limit files to 800 lines and functions to 15 including signatures, callbacks and tests. Reuse shared controls and helpers. No new code comments unless requested.
- Keep media local, libmpv in process and preview working. Read [mpv safety](src/lib/player/mpv/AGENTS.md) before native playback changes.
- Use Windows-native Node 24+, Rust, Tauri and PowerShell 7. Run `npm run check` and [relevant tests](tests/AGENTS.md). Review the diff and report manual gaps. [Development and skills](docs/development.md#project-skills)
