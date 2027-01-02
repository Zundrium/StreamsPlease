<script lang="ts">
  import type { LibraryProfile } from '$lib/library/profile-types';
  import { cn } from '$lib/ui/classes';

  let { profile, class: className }: { profile: LibraryProfile; class?: string } = $props();
  const initial = $derived([...new Intl.Segmenter().segment(profile.name.trim())][0]?.segment.toLocaleUpperCase());
</script>

<span
  class={cn('grid size-9 shrink-0 place-items-center rounded-full text-sm font-semibold text-white', className)}
  style:background-color={profile.color} aria-hidden="true"
>{initial}</span>
