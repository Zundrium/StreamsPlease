# Screens

Each screen owns its layout and screen-specific children. `../app/StreamsPleaseApp.svelte` passes data and callbacks. Keep reusable controls in `../ui/` and share catalog visuals through `../catalog/components/`.

- `library/` shows saved series. `search/` handles provider results. `schedule/` is the AniList season tab. All three share `details/ShowDetailsPage.svelte` and `../catalog/detail-navigation.svelte.ts`.
- `titles/` is the Cinemeta tab. `SeasonList.svelte` is shared with `search/`. `../catalog/titles.svelte.ts` holds the list and `title-seasons.svelte.ts` opens a movie or the seasons of a series.
- `details/` owns the story, timeline and episode list. `discovery/` owns trailer browsing and reactions. Both use `../catalog/show-details.svelte.ts`.
- `player/` owns the video surface, status and transport. Room controls live in `../room/components/`. `settings/` groups account and provider panels.

Use Svelte 5 runes, typed props, `$lib` imports and existing Lily components. Check loading, empty and error states at phone and desktop sizes.
