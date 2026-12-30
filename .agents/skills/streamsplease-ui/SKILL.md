---
name: streamsplease-ui
description: Build or change a StreamsPlease Svelte screen, shared Lily component or interaction, including responsive and keyboard behavior.
---

# Change a screen or control

Find a similar interaction by visible label, then inspect its imports and one consumer. Check `src/lib/ui/AGENTS.md` for existing controls and `src/lib/pages/AGENTS.md` for screen ownership.

1. Put page-specific visual behavior beside the page. Put feature state in the matching `src/lib/<feature>/` module. Share a component in `ui/` when it can accept typed props without knowing the feature.
2. Start with `Button`, `ChoiceGroup`, `SearchInput`, the Lily form controls and layout helpers. Extend a shared variant once if multiple callers need the same state or appearance. Use `surface` for a custom layout, `option` for a selectable row and `size="icon"` with an accessible label for icon actions.
3. Use Svelte 5 runes, `$lib` imports, existing Tailwind tokens and `@lucide/svelte`. Prefer a named callback or selector to repeated template logic. Keep methods within 15 lines by extracting one action or decision at a time.
4. Preserve focus, keyboard use, disabled and pending states, empty results, failures, remote media reveal and reduced motion. Keep interactive children outside clickable parent controls.
5. Exercise the interaction through the deterministic preview. For a shared change check at least two consumers, light and dark themes, and small and wide layouts. Run `npm run verify` and inspect the affected view.

Example for an icon action in a Svelte component

```svelte
<Button variant="ghost" size="icon" aria-label="Clear filter" onclick={clearFilter}>
  <X class="size-4" />
</Button>
```
