# Shared Lily UI

- Import `Button` from `$lib/ui/button`. `button/button.svelte` owns variants, sizes, focus states and links. `choice-group/ChoiceGroup.svelte` supplies keyboard-accessible radio rows and pills. `input-group/SearchInput.svelte` owns search and clear behavior.
- Check existing primitives and `layout/` before adding a component. Use `classes.ts` for class merging, `src/app.css` for tokens and `@lucide/svelte` for icons.
- Use `media/RevealImage.svelte` and `RevealFrame.svelte` for remote media. Preserve reduced motion, accessibility and keyboard focus.
- Keep API calls and feature decisions in the owning feature. Test affected consumers with `npm run test:preview`. See the [UI workflow](../../../.agents/skills/streamsplease-ui/SKILL.md).
