# Catalog backend

- Start in `mod.rs` for the Tauri commands, provider registry and per-client MyAnimeList session. `media.rs` validates the shared response shape.
- `http.rs` controls concurrency, rate limits and caching. `../http_body.rs` enforces each provider’s response size limit. Keep the second cache check after acquiring a permit and recheck cooldowns after waiting.
- `identity.rs` resolves AniList IDs. `identity/source.rs` refreshes Fribb, `identity/cache.rs` handles bounded reads and atomic writes, and `identity/index.rs` excludes ambiguous mappings in either direction.
- `mapping.rs` filters Jikan, Kitsu and MyAnimeList pages before resolving IDs. `recommendations.rs` combines votes from mapped seeds. Provider files own request routes and limits. Each provider’s `media.rs` handles its field formats.
- `anilist/` contains GraphQL queries, title matching and recommendation ranking. `show_metadata.rs` merges AniList details into archive shows.
- `cinemeta.rs` lists movies and series by IMDb ID and skips the identity resolver. `cinemeta/media.rs` turns a series into one title per season.
- `series.rs`, `aniskip.rs` and `ratings.rs` own timelines, episode markers and ratings. Run `cargo test --manifest-path src-tauri/Cargo.toml --lib catalog::` with Windows tools from the repository root.
